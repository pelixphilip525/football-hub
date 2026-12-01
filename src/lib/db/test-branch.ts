/**
 * Fail-closed helpers for Phase 3.2 isolated Neon branch rehearsal.
 * Never logs or returns raw connection strings / secrets.
 */

export type SafeEndpointIdentity = {
  hostFingerprint: string;
  databaseName: string | null;
  isPooler: boolean;
  port: string | null;
};

export type TestBranchGateResult =
  | {
      ok: true;
      expectedBranchName: string;
      testPooled: SafeEndpointIdentity;
      testDirect: SafeEndpointIdentity;
      productionPooled: SafeEndpointIdentity | null;
      productionDirect: SafeEndpointIdentity | null;
    }
  | {
      ok: false;
      code:
        | "missing_test_urls"
        | "missing_production_baseline"
        | "test_equals_production"
        | "role_override_points_to_production"
        | "invalid_url";
      message: string;
    };

function fingerprintHost(host: string): string {
  // Stable non-secret label for comparisons/reports (no credentials).
  return host.toLowerCase();
}

export function parseEndpointIdentity(connectionString: string): SafeEndpointIdentity {
  const normalized = connectionString
    .trim()
    .replace(/^postgresql:/i, "http:")
    .replace(/^postgres:/i, "http:");
  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    throw new Error("invalid_url");
  }
  const host = url.hostname;
  if (!host) throw new Error("invalid_url");
  return {
    hostFingerprint: fingerprintHost(host),
    databaseName: (url.pathname || "").replace(/^\//, "") || null,
    isPooler: host.includes("-pooler") || host.includes("pooler"),
    port: url.port || null,
  };
}

export type EnvMap = Record<string, string | undefined>;

function readTrimmed(env: EnvMap, key: string): string | undefined {
  const value = env[key]?.trim();
  return value || undefined;
}

const ROLE_OVERRIDE_KEYS = [
  "DATABASE_CORE_URL",
  "DATABASE_MATCHES_URL",
  "DATABASE_STATISTICS_URL",
  "DATABASE_HISTORY_URL",
  "DATABASE_SYSTEM_URL",
] as const;

/**
 * Ensure TEST_* URLs exist, differ from production, and role overrides
 * do not silently point rehearsal traffic at production.
 */
export function assertIsolatedTestBranchGate(
  env: EnvMap = process.env,
): TestBranchGateResult {
  const testPooled = readTrimmed(env, "TEST_DATABASE_URL");
  const testDirect = readTrimmed(env, "TEST_DATABASE_DIRECT_URL");
  const prodPooled = readTrimmed(env, "DATABASE_URL");
  const prodDirect = readTrimmed(env, "DATABASE_DIRECT_URL");
  const expectedBranchName =
    readTrimmed(env, "TEST_NEON_BRANCH_NAME") || "phase3-migration-test";

  if (!testPooled || !testDirect) {
    return {
      ok: false,
      code: "missing_test_urls",
      message:
        "TEST_DATABASE_URL and TEST_DATABASE_DIRECT_URL are required for Phase 3.2 rehearsal. Do not reuse DATABASE_URL.",
    };
  }

  if (!prodPooled || !prodDirect) {
    return {
      ok: false,
      code: "missing_production_baseline",
      message:
        "DATABASE_URL and DATABASE_DIRECT_URL must remain configured so the gate can prove the test branch is distinct.",
    };
  }

  let testPooledId: SafeEndpointIdentity;
  let testDirectId: SafeEndpointIdentity;
  let prodPooledId: SafeEndpointIdentity;
  let prodDirectId: SafeEndpointIdentity;
  try {
    testPooledId = parseEndpointIdentity(testPooled);
    testDirectId = parseEndpointIdentity(testDirect);
    prodPooledId = parseEndpointIdentity(prodPooled);
    prodDirectId = parseEndpointIdentity(prodDirect);
  } catch {
    return {
      ok: false,
      code: "invalid_url",
      message: "One or more database URLs could not be parsed (values not logged).",
    };
  }

  const sameString =
    testPooled === prodPooled ||
    testPooled === prodDirect ||
    testDirect === prodPooled ||
    testDirect === prodDirect;

  const sameHost =
    testPooledId.hostFingerprint === prodPooledId.hostFingerprint ||
    testPooledId.hostFingerprint === prodDirectId.hostFingerprint ||
    testDirectId.hostFingerprint === prodPooledId.hostFingerprint ||
    testDirectId.hostFingerprint === prodDirectId.hostFingerprint;

  if (sameString || sameHost) {
    return {
      ok: false,
      code: "test_equals_production",
      message:
        "Fail closed: TEST database endpoint matches production. Refusing Phase 3.2 rehearsal.",
    };
  }

  for (const key of ROLE_OVERRIDE_KEYS) {
    const override = readTrimmed(env, key);
    if (!override) continue;
    try {
      const id = parseEndpointIdentity(override);
      if (
        id.hostFingerprint === prodPooledId.hostFingerprint ||
        id.hostFingerprint === prodDirectId.hostFingerprint
      ) {
        // Overrides that equal production are normal for app runtime, but must
        // not be used as the rehearsal target. Rehearsal scripts ignore them;
        // this flag documents the risk if someone wires them into tests.
        if (
          id.hostFingerprint === testPooledId.hostFingerprint ||
          id.hostFingerprint === testDirectId.hostFingerprint
        ) {
          continue;
        }
      }
      // If a role override equals the *test* host, that is fine for intentional wiring.
      // If it equals production while tests somehow used role routing, fail.
      if (
        (id.hostFingerprint === prodPooledId.hostFingerprint ||
          id.hostFingerprint === prodDirectId.hostFingerprint) &&
        env.FH_PHASE32_USE_ROLE_ROUTING === "true"
      ) {
        return {
          ok: false,
          code: "role_override_points_to_production",
          message: `Fail closed: ${key} points at production while FH_PHASE32_USE_ROLE_ROUTING=true.`,
        };
      }
    } catch {
      return {
        ok: false,
        code: "invalid_url",
        message: `Invalid ${key} (value not logged).`,
      };
    }
  }

  return {
    ok: true,
    expectedBranchName,
    testPooled: testPooledId,
    testDirect: testDirectId,
    productionPooled: prodPooledId,
    productionDirect: prodDirectId,
  };
}

export function requireIsolatedTestBranch(env: EnvMap = process.env) {
  const gate = assertIsolatedTestBranchGate(env);
  if (!gate.ok) {
    throw new Error(`[phase32] ${gate.message}`);
  }
  return gate;
}

/** Connection URLs for rehearsal only — callers must not log return values. */
export function getTestBranchUrls(env: EnvMap = process.env) {
  requireIsolatedTestBranch(env);
  return {
    pooled: env.TEST_DATABASE_URL!.trim(),
    direct: env.TEST_DATABASE_DIRECT_URL!.trim(),
  };
}
