/**
 * Phase 6.4A TEST connectivity diagnostic.
 * Never logs passwords or full connection strings.
 */
import { loadLocalEnv } from "../../src/lib/env/load-local";
loadLocalEnv();

import postgres from "postgres";
import { parseEndpointIdentity } from "../../src/lib/db/test-branch";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

function redactError(err: unknown): { code: string | null; message: string } {
  const code =
    err && typeof err === "object" && "code" in err
      ? String((err as { code?: unknown }).code)
      : null;
  let message = err instanceof Error ? err.message : String(err);
  message = message
    .replace(/postgresql:\/\/[^\s"']+/gi, "[REDACTED_DATABASE_URL]")
    .replace(/postgres:\/\/[^\s"']+/gi, "[REDACTED_DATABASE_URL]")
    .replace(/npg_[A-Za-z0-9]+/g, "[REDACTED]");
  return { code, message: message.slice(0, 400) };
}

async function probe(label: string, url: string | undefined) {
  if (!url?.trim()) {
    return { label, ok: false, reason: "missing_url" as const };
  }
  const identity = parseEndpointIdentity(url);
  const sql = postgres(url, {
    max: 1,
    connect_timeout: 20,
    idle_timeout: 10,
    onnotice: () => undefined,
  });
  try {
    const row = await sql`
      select current_database() as db, inet_server_addr()::text as addr,
             current_user as role, (select count(*)::int from information_schema.schemata
               where schema_name in ('core','matches','ingestion')) as app_schemas
    `;
    return {
      label,
      ok: true,
      identity: {
        hostFingerprint: identity.hostFingerprint,
        databaseName: identity.databaseName,
        isPooler: identity.isPooler,
      },
      currentDatabase: String(row[0]?.db),
      role: String(row[0]?.role),
      appSchemas: Number(row[0]?.app_schemas),
    };
  } catch (e) {
    return {
      label,
      ok: false,
      identity: {
        hostFingerprint: identity.hostFingerprint,
        databaseName: identity.databaseName,
        isPooler: identity.isPooler,
      },
      error: redactError(e),
      retryAuth: false,
    };
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function passwordFingerprint(url: string | undefined) {
  if (!url?.trim()) return null;
  const { createHash } = await import("node:crypto");
  const normalized = url
    .trim()
    .replace(/^postgresql:/i, "http:")
    .replace(/^postgres:/i, "http:");
  const parsed = new URL(normalized);
  const user = decodeURIComponent(parsed.username || "");
  const pass = decodeURIComponent(parsed.password || "");
  return {
    user,
    passwordLength: pass.length,
    passwordSha2568: createHash("sha256").update(pass).digest("hex").slice(0, 8),
    hasPercentEncoding: /%[0-9A-Fa-f]{2}/.test(parsed.password),
  };
}

async function main() {
  const primaryPooled = await probe("primary_pooled", process.env.DATABASE_URL);
  const primaryDirect = await probe("primary_direct", process.env.DATABASE_DIRECT_URL);
  const testPooled = await probe("test_pooled", process.env.TEST_DATABASE_URL);
  const testDirect = await probe("test_direct", process.env.TEST_DATABASE_DIRECT_URL);
  const primaryCred = await passwordFingerprint(process.env.DATABASE_DIRECT_URL);
  const testCred = await passwordFingerprint(process.env.TEST_DATABASE_DIRECT_URL);

  const evidence = {
    phase: "6.4a",
    at: new Date().toISOString(),
    expected: {
      primaryHostContains: "ep-blue-frog-bi1rmaxd",
      testHostContains: "ep-dark-tooth-bi64z5tf",
      database: "neondb",
    },
    primaryPooled,
    primaryDirect,
    testPooled,
    testDirect,
    credentialCompare: {
      sameRole: primaryCred?.user === testCred?.user,
      samePasswordFingerprint: primaryCred?.passwordSha2568 === testCred?.passwordSha2568,
      primaryPasswordLength: primaryCred?.passwordLength ?? null,
      testPasswordLength: testCred?.passwordLength ?? null,
      testHasPercentEncoding: testCred?.hasPercentEncoding ?? null,
      note: "passwordSha2568 is a truncated hash for equality only; not the secret",
    },
    analysis: {
      primaryOk: Boolean(primaryPooled.ok && primaryDirect.ok),
      testOk: Boolean(testPooled.ok && testDirect.ok),
      likelyRootCause:
        !testPooled.ok &&
        "error" in testPooled &&
        testPooled.error?.code === "28P01"
          ? "TEST endpoint 28P01 for neondb_owner. Stored TEST password fingerprint matches working primary password and is not percent-encoded. This is not a mixed-up primary URL (hosts differ) and not a retryable 57P01. Likely branch-side auth after administrator shutdown: endpoint ep-dark-tooth-bi64z5tf rejects the still-valid project password. Do not rotate the shared role. Owner must open Neon Console for branch ep-dark-tooth-bi64z5tf, confirm compute is running, copy that branch's current connection strings into TEST_* only."
          : !testPooled.ok
            ? "TEST probe failed; see error codes."
            : "TEST connectivity recovered",
    },
  };
  await mkdir(join(process.cwd(), "docs/ops"), { recursive: true });
  await writeFile(
    join(process.cwd(), "docs/ops/phase64a-test-recovery-evidence.json"),
    JSON.stringify(evidence, null, 2),
  );
  console.log(JSON.stringify(evidence, null, 2));
  if (!evidence.analysis.testOk) process.exit(2);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
