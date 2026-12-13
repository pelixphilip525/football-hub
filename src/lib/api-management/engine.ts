import type { z } from "zod";
import { createMemoryResponseCache, type ResponseCache } from "./cache";
import { allowRequest, recordOutcome } from "./circuit-breaker";
import { systemClock } from "./clock";
import { putCredentialCooldown, selectCredential } from "./credential-selector";
import type { CredentialEnvMap } from "./credential-env";
import { ApiManagementError } from "./errors";
import { isCapabilityUsable } from "./provider-capabilities";
import { getProvider } from "./provider-registry";
import { applySafetyReserve } from "./quota-manager";
import {
  confirmReservation,
  reconcileFromHeaders,
  reserveQuota,
} from "./quota-reservation";
import { allowsSafetyReserveBypass } from "./priority-scheduler";
import { createLocalSingleFlight, type SingleFlight } from "./request-deduplication";
import { executeHttp, validateWithSchema, type HttpTransport } from "./request-executor";
import { buildCacheKey, buildRequestIdentity } from "./request-identity";
import {
  computeBackoffMs,
  DEFAULT_RETRY_POLICY,
  shouldRetry,
  waitForRetry,
  type RetryPolicy,
} from "./retry-policy";
import type { ApiManagementStore } from "./store";
import type {
  Clock,
  EngineRequest,
  EngineResult,
  RequestPriority,
} from "./types";
import { createUsageTracker, type UsageTracker } from "./usage-tracker";

export type ApiEngine = {
  execute<T = unknown>(
    req: EngineRequest,
    opts?: { schema?: z.ZodType<T> },
  ): Promise<EngineResult<T>>;
  usage: UsageTracker;
  cache: ResponseCache;
};

export type CreateApiEngineOptions = {
  store: ApiManagementStore;
  env?: CredentialEnvMap;
  clock?: Clock;
  transport?: HttpTransport;
  cache?: ResponseCache;
  singleFlight?: SingleFlight;
  usage?: UsageTracker;
  retryPolicy?: RetryPolicy;
  /** Default true in Phase 4 — adapters should pass useMock or mock transport. */
  defaultUseMock?: boolean;
};

export function createApiEngine(options: CreateApiEngineOptions): ApiEngine {
  const clock = options.clock ?? systemClock;
  const cache = options.cache ?? createMemoryResponseCache();
  const singleFlight = options.singleFlight ?? createLocalSingleFlight();
  const usage = options.usage ?? createUsageTracker();
  const retryPolicy = options.retryPolicy ?? DEFAULT_RETRY_POLICY;
  const env = options.env ?? process.env;

  async function executeOnce<T>(
    req: EngineRequest,
    schema?: z.ZodType<T>,
  ): Promise<EngineResult<T>> {
    const provider = getProvider(req.provider);
    if (!provider || !provider.enabled) {
      return {
        ok: false,
        errorClass: "unavailable",
        message: `Provider unavailable: ${req.provider}`,
        retryable: false,
      };
    }
    if (!isCapabilityUsable(req.provider, req.capability)) {
      return {
        ok: false,
        errorClass: "unsupported",
        message: `Capability ${req.capability} not usable on ${req.provider}`,
        retryable: false,
      };
    }

    const identity = buildRequestIdentity(req);
    const cacheKey = buildCacheKey(req);
    const nowMs = clock.now().getTime();

    if (!req.skipCache && req.cacheTtlMs !== 0) {
      const hit = cache.get<T>(cacheKey, nowMs);
      if (hit !== undefined) {
        usage.record({
          provider: req.provider,
          operation: req.operation,
          ok: true,
          cacheHit: true,
          latencyMs: 0,
        });
        return {
          ok: true,
          data: hit,
          source: {
            provider: req.provider,
            operation: req.operation,
            capability: req.capability,
            fetchedAt: clock.now().toISOString(),
            cacheHit: true,
            fromDedupe: false,
          },
          latencyMs: 0,
        };
      }
    }

    const breakerScope = `provider:${req.provider}`;
    if (!allowRequest(breakerScope, nowMs)) {
      return {
        ok: false,
        errorClass: "circuit_open",
        message: `Circuit open for ${req.provider}`,
        retryable: true,
      };
    }

    const flight = await singleFlight.run(identity, async () => {
      const selection = await selectCredential({
        store: options.store,
        providerCode: req.provider,
        env,
        clock,
      });
      if (!selection.ok) {
        throw new ApiManagementError("unavailable", selection.message, {
          retryable: true,
        });
      }

      const priority: RequestPriority = req.priority ?? "standard";
      const effectiveDaily = allowsSafetyReserveBypass(priority)
        ? (selection.quotaGroup.dailyLimit ?? null)
        : applySafetyReserve(selection.quotaGroup.dailyLimit ?? null);

      const reserved = await reserveQuota({
        store: options.store,
        quotaGroup: selection.quotaGroup,
        requestKey: identity,
        credentialId: selection.credential?.id ?? null,
        clock,
        effectiveDailyLimit: effectiveDaily,
      });
      if (!reserved.ok) {
        throw new ApiManagementError(
          reserved.reason === "minute_exhausted" ? "rate_limited" : "quota_exhausted",
          reserved.message,
          { retryable: true },
        );
      }

      let http: Awaited<ReturnType<typeof executeHttp>>;
      try {
        http = await executeHttp({
          providerCode: req.provider,
          method: req.method,
          path: req.path,
          query: req.query,
          body: req.body,
          secret: selection.secret,
          timeoutMs: req.timeoutMs,
          transport: options.transport,
          correlationId: identity,
        });
      } catch (error) {
        if (error instanceof ApiManagementError && error.errorClass === "rate_limited" && selection.credential) {
          const until = clock.now().getTime() + (error.retryAfterMs ?? 60_000);
          await putCredentialCooldown(
            options.store,
            selection.credential.id,
            `cooldown:${selection.credential.id}`,
            until,
            clock.now().getTime(),
          );
        }
        throw error;
      }

      let data = http.json as T;
      if (schema) {
        data = validateWithSchema(schema, http.json);
      }

      await confirmReservation(
        options.store,
        reserved.reservation,
        selection.quotaGroup,
        clock,
      );

      // Optional header reconciliation (API-Football style)
      reconcileFromHeaders({
        remaining: http.headers.get("x-ratelimit-remaining"),
        limit: http.headers.get("x-ratelimit-limit"),
        reset: http.headers.get("x-ratelimit-reset"),
      });

      if (selection.credential) {
        await options.store.setCredentialHealth(selection.credential.id, "healthy");
      }
      recordOutcome(breakerScope, true, undefined, clock.now().getTime());

      const ttl = req.cacheTtlMs ?? 60_000;
      if (!req.skipCache && ttl > 0) {
        cache.set(cacheKey, data, ttl, clock.now().getTime(), http.bytes);
      }

      return {
        ok: true as const,
        data,
        source: {
          provider: req.provider,
          operation: req.operation,
          capability: req.capability,
          credentialEnvVar: selection.credential?.secretEnvVar,
          fetchedAt: clock.now().toISOString(),
          cacheHit: false,
          fromDedupe: false,
        },
        latencyMs: http.latencyMs,
      };
    });

    if (flight.shared && flight.value.ok) {
      return {
        ...flight.value,
        source: { ...flight.value.source, fromDedupe: true },
      };
    }
    return flight.value;
  }

  return {
    usage,
    cache,
    async execute<T>(req: EngineRequest, opts?: { schema?: z.ZodType<T> }) {
      let attempt = 0;
      let lastError: ApiManagementError | null = null;
      const started = Date.now();

      while (true) {
        try {
          const result = await executeOnce<T>(req, opts?.schema);
          if (result.ok) {
            usage.record({
              provider: req.provider,
              operation: req.operation,
              ok: true,
              cacheHit: result.source.cacheHit,
              retries: attempt,
              latencyMs: result.latencyMs,
            });
            return result;
          }
          // executeOnce returns soft failures without throw for some cases
          if (!result.retryable || !shouldRetry(result.errorClass, attempt, retryPolicy)) {
            usage.record({
              provider: req.provider,
              operation: req.operation,
              ok: false,
              rateLimited: result.errorClass === "rate_limited",
              retries: attempt,
              latencyMs: Date.now() - started,
            });
            recordOutcome(
              `provider:${req.provider}`,
              false,
              result.errorClass,
              clock.now().getTime(),
            );
            return result;
          }
          const delay =
            result.retryAfterMs ??
            computeBackoffMs(attempt, retryPolicy);
          await waitForRetry(delay, clock);
          attempt += 1;
        } catch (err) {
          const am =
            err instanceof ApiManagementError
              ? err
              : new ApiManagementError(
                  "internal",
                  err instanceof Error ? err.message : "Unknown error",
                );
          lastError = am;
          recordOutcome(
            `provider:${req.provider}`,
            false,
            am.errorClass,
            clock.now().getTime(),
          );
          if (!shouldRetry(am.errorClass, attempt, retryPolicy)) {
            usage.record({
              provider: req.provider,
              operation: req.operation,
              ok: false,
              rateLimited: am.errorClass === "rate_limited",
              retries: attempt,
              latencyMs: Date.now() - started,
            });
            return {
              ok: false,
              errorClass: am.errorClass,
              message: am.message,
              retryable: am.retryable,
              statusCode: am.statusCode,
              retryAfterMs: am.retryAfterMs,
            };
          }
          const delay =
            am.retryAfterMs ?? computeBackoffMs(attempt, retryPolicy);
          await waitForRetry(delay, clock);
          attempt += 1;
        }
      }
      // unreachable
      return {
        ok: false,
        errorClass: lastError?.errorClass ?? "internal",
        message: lastError?.message ?? "Retry exhausted",
        retryable: false,
      };
    },
  };
}
