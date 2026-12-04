/**
 * Fail-closed restore target identity checks for Phase 5.3.
 * Never logs connection strings or passwords.
 */
import {
  parseEndpointIdentity,
  type SafeEndpointIdentity,
} from "@/lib/db/test-branch";

export type RestoreTargetGateResult =
  | {
      ok: true;
      expectedBranchName: string;
      expectedDatabaseName: string;
      restore: SafeEndpointIdentity;
      production: SafeEndpointIdentity;
      test: SafeEndpointIdentity;
      admin: SafeEndpointIdentity;
    }
  | {
      ok: false;
      code:
        | "missing_restore_url"
        | "missing_baselines"
        | "branch_name_mismatch"
        | "database_name_mismatch"
        | "restore_equals_production"
        | "restore_equals_test"
        | "admin_equals_production"
        | "admin_equals_test"
        | "invalid_url";
      message: string;
    };

export type RestoreEnvMap = Record<string, string | undefined>;

function readTrimmed(env: RestoreEnvMap, key: string): string | undefined {
  const value = env[key]?.trim();
  return value || undefined;
}

/** Replace pathname database name while preserving query/auth. */
export function withDatabaseName(connectionString: string, databaseName: string): string {
  const normalized = connectionString
    .trim()
    .replace(/^postgresql:/i, "http:")
    .replace(/^postgres:/i, "http:");
  const url = new URL(normalized);
  url.pathname = `/${databaseName}`;
  return url.toString().replace(/^http:/i, "postgresql:");
}

/**
 * Gate: restore admin URL (branch) and target database must be distinct from
 * primary and phase3-migration-test. Branch/database names must match expected.
 */
export function assertRestoreTargetGate(
  env: RestoreEnvMap = process.env,
): RestoreTargetGateResult {
  const restoreAdmin = readTrimmed(env, "RESTORE_DATABASE_DIRECT_URL");
  const prodDirect = readTrimmed(env, "DATABASE_DIRECT_URL");
  const testDirect = readTrimmed(env, "TEST_DATABASE_DIRECT_URL");
  const expectedBranchName =
    readTrimmed(env, "RESTORE_NEON_BRANCH_NAME") || "phase53-restore-verify";
  const expectedDatabaseName =
    readTrimmed(env, "RESTORE_DATABASE_NAME") || "football_hub_restore_verify";
  /** Allowed empty DBs on the restore branch — never overwrite primary/TEST. */
  const ALLOWED_RESTORE_DATABASES = new Set([
    "football_hub_restore_verify",
    "football_hub_phase611_restore",
    "football_hub_phase62_restore",
    "football_hub_phase63b_restore",
    "football_hub_phase63c2_restore",
    "football_hub_phase63c3a_restore",
    "football_hub_phase63c3b_restore",
    "football_hub_phase63c3b_restore_b",
    "football_hub_phase63c4a_restore",
    "football_hub_phase63c4b_restore",
    "football_hub_phase63c4c_restore",
    "football_hub_phase64a_restore",
    "football_hub_phase64a_restore_b",
    "football_hub_phase64a_historical_restore",
    "football_hub_phase64b_restore",
    "football_hub_phase64b_secondary_restore",
    "football_hub_phase64c_restore",
    "football_hub_phase64c_history_restore",
    "football_hub_phase64d1_restore",
    "football_hub_phase64d1_uefa_restore",
    "football_hub_phase64d1f_finalized_restore",
    "football_hub_phase64d2b_international_restore",
    "football_hub_phase64d2c2_copa_america_restore",
    "football_hub_phase65a_branding_restore",
    "football_hub_phase65b1_player_media_restore",
  ]);

  if (!restoreAdmin) {
    return {
      ok: false,
      code: "missing_restore_url",
      message: "RESTORE_DATABASE_DIRECT_URL is required for isolated restore.",
    };
  }
  if (!prodDirect || !testDirect) {
    return {
      ok: false,
      code: "missing_baselines",
      message:
        "DATABASE_DIRECT_URL and TEST_DATABASE_DIRECT_URL required to prove restore target is distinct.",
    };
  }
  if (expectedBranchName !== "phase53-restore-verify") {
    return {
      ok: false,
      code: "branch_name_mismatch",
      message: `Expected RESTORE_NEON_BRANCH_NAME=phase53-restore-verify (got ${expectedBranchName})`,
    };
  }
  if (!ALLOWED_RESTORE_DATABASES.has(expectedDatabaseName)) {
    return {
      ok: false,
      code: "database_name_mismatch",
      message: `RESTORE_DATABASE_NAME must be one of: ${[...ALLOWED_RESTORE_DATABASES].join(", ")} (got ${expectedDatabaseName})`,
    };
  }

  let admin: SafeEndpointIdentity;
  let production: SafeEndpointIdentity;
  let test: SafeEndpointIdentity;
  let restore: SafeEndpointIdentity;
  try {
    admin = parseEndpointIdentity(restoreAdmin);
    production = parseEndpointIdentity(prodDirect);
    test = parseEndpointIdentity(testDirect);
    restore = parseEndpointIdentity(withDatabaseName(restoreAdmin, expectedDatabaseName));
  } catch {
    return {
      ok: false,
      code: "invalid_url",
      message: "One or more database URLs could not be parsed (values not logged).",
    };
  }

  if (admin.hostFingerprint === production.hostFingerprint) {
    return {
      ok: false,
      code: "admin_equals_production",
      message: "Restore branch endpoint matches production — refuse.",
    };
  }
  if (admin.hostFingerprint === test.hostFingerprint) {
    return {
      ok: false,
      code: "admin_equals_test",
      message: "Restore branch endpoint matches phase3-migration-test — refuse.",
    };
  }
  if (restore.hostFingerprint === production.hostFingerprint) {
    return {
      ok: false,
      code: "restore_equals_production",
      message: "Restore database endpoint matches production — refuse.",
    };
  }
  if (restore.hostFingerprint === test.hostFingerprint) {
    return {
      ok: false,
      code: "restore_equals_test",
      message: "Restore database endpoint matches TEST — refuse.",
    };
  }
  if (restore.databaseName !== expectedDatabaseName) {
    return {
      ok: false,
      code: "database_name_mismatch",
      message: "Restore target database name mismatch after URL rewrite.",
    };
  }

  return {
    ok: true,
    expectedBranchName,
    expectedDatabaseName,
    restore,
    production,
    test,
    admin,
  };
}
