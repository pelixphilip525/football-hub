import { z } from "zod";
import {
  ApiManagementError,
  classifyHttpStatus,
  parseRetryAfterMs,
  sanitizeErrorMessage,
} from "./errors";
import { isHostAllowed, requireProvider } from "./provider-registry";
import type { AuthMethod } from "./types";

export type HttpTransport = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export type ExecuteHttpInput = {
  providerCode: string;
  method?: "GET" | "POST";
  path: string;
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  secret?: string | null;
  timeoutMs?: number;
  maxBytes?: number;
  transport?: HttpTransport;
  correlationId?: string;
};

export type ExecuteHttpSuccess = {
  ok: true;
  status: number;
  headers: Headers;
  json: unknown;
  bytes: number;
  latencyMs: number;
};

function buildUrl(
  baseUrl: string,
  path: string,
  query?: ExecuteHttpInput["query"],
): URL {
  const base = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  const rel = path.replace(/^\//, "");
  const url = new URL(rel, base);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null) continue;
      url.searchParams.set(k, String(v));
    }
  }
  return url;
}

function applyAuth(
  headers: Headers,
  url: URL,
  method: AuthMethod,
  paramName: string | undefined,
  secret: string | null | undefined,
): void {
  if (!secret || method === "none") return;
  const name = paramName ?? "Authorization";
  if (method === "api_key_header" || method === "bearer") {
    if (method === "bearer") {
      headers.set("Authorization", `Bearer ${secret}`);
    } else {
      headers.set(name, secret);
    }
  } else if (method === "api_key_query") {
    url.searchParams.set(name, secret);
  }
}

export async function executeHttp(
  input: ExecuteHttpInput,
): Promise<ExecuteHttpSuccess> {
  const provider = requireProvider(input.providerCode);
  const url = buildUrl(provider.baseUrl, input.path, input.query);

  if (!isHostAllowed(provider, url.hostname)) {
    throw new ApiManagementError(
      "ssrf_blocked",
      `Host not allowlisted: ${url.hostname}`,
      { retryable: false },
    );
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ApiManagementError("ssrf_blocked", "Unsupported URL protocol", {
      retryable: false,
    });
  }

  const headers = new Headers({
    Accept: "application/json",
  });
  if (provider.userAgent) {
    headers.set("User-Agent", provider.userAgent);
  }
  applyAuth(
    headers,
    url,
    provider.authMethod,
    provider.authParamName,
    input.secret,
  );

  const method = input.method ?? "GET";
  let body: string | undefined;
  if (method === "POST" && input.body !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(input.body);
  }

  const timeoutMs = input.timeoutMs ?? provider.defaultTimeoutMs;
  const maxBytes = input.maxBytes ?? 2_000_000;
  const transport = input.transport ?? fetch;
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await transport(url, {
      method,
      headers,
      body,
      signal: controller.signal,
      redirect: "error",
    });

    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new ApiManagementError(
        "response_too_large",
        `Response exceeded ${maxBytes} bytes`,
        { retryable: false, statusCode: res.status },
      );
    }

    const text = new TextDecoder().decode(buf);
    let json: unknown = null;
    const ct = res.headers.get("content-type") ?? "";
    const looksJson =
      ct.includes("application/json") ||
      ct.includes("text/plain") ||
      ct.includes("application/sparql-results+json");
    if (text && looksJson) {
      try {
        json = JSON.parse(text);
      } catch {
        if (ct.includes("application/json") || ct.includes("sparql-results")) {
          throw new ApiManagementError(
            "provider_error",
            "Invalid JSON response",
            { retryable: false, statusCode: res.status },
          );
        }
        json = { raw: text };
      }
    } else if (text) {
      // Last resort: attempt JSON for static hosts that omit content-type
      try {
        json = JSON.parse(text);
      } catch {
        json = { raw: text };
      }
    }

    if (!res.ok) {
      const classified = classifyHttpStatus(res.status);
      const retryAfterMs = parseRetryAfterMs(
        res.headers.get("retry-after"),
        Date.now(),
      );
      throw new ApiManagementError(
        classified.errorClass,
        `HTTP ${res.status}`,
        {
          retryable: classified.retryable,
          statusCode: res.status,
          retryAfterMs,
        },
      );
    }

    return {
      ok: true,
      status: res.status,
      headers: res.headers,
      json,
      bytes: buf.byteLength,
      latencyMs: Date.now() - started,
    };
  } catch (err) {
    if (err instanceof ApiManagementError) throw err;
    if (err instanceof Error && err.name === "AbortError") {
      throw new ApiManagementError("timeout", "Request timed out", {
        retryable: true,
      });
    }
    throw new ApiManagementError(
      "network",
      sanitizeErrorMessage(err instanceof Error ? err.message : "Network error"),
      { retryable: true },
    );
  } finally {
    clearTimeout(timer);
  }
}

export function validateWithSchema<T>(
  schema: z.ZodType<T>,
  data: unknown,
): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    throw new ApiManagementError(
      "validation",
      `Response schema validation failed: ${parsed.error.issues[0]?.message ?? "invalid"}`,
      { retryable: false },
    );
  }
  return parsed.data;
}
