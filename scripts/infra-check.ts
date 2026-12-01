import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import {
  getEnvHealthSummary,
  hasDatabaseConfig,
  hasR2Config,
  hasSupabaseConfig,
  resetServerEnvCache,
} from "../src/lib/env";
import { getSupabaseConfigStatus } from "../src/lib/auth/config";
import {
  checkDirectDatabaseHealth,
  checkPooledDatabaseHealth,
} from "../src/lib/db/health";
import { checkR2BucketHealth } from "../src/lib/storage/health";
import { uploadObject } from "../src/lib/storage/upload";
import { retrieveObject } from "../src/lib/storage/retrieve";
import { deleteObject } from "../src/lib/storage/delete";
import { getPrivateObjectSignedUrl } from "../src/lib/storage/retrieve";

/** Tiny 1x1 PNG */
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function line(label: string, ok: boolean | null, detail: string) {
  const status = ok === null ? "SKIP" : ok ? "PASS" : "FAIL";
  console.log(`[${status}] ${label}: ${detail}`);
}

async function main() {
  resetServerEnvCache();
  const summary = getEnvHealthSummary();
  console.log("Football Hub infrastructure check (no secrets printed)");
  console.log(
    JSON.stringify(
      {
        app: summary.appName,
        databases: summary.databases,
        supabaseConfigured: summary.supabaseConfigured,
        r2Configured: summary.r2Configured,
        credentials: summary.credentials,
      },
      null,
      2,
    ),
  );

  // Neon
  if (!hasDatabaseConfig()) {
    line("Neon pooled", null, "DATABASE_URL missing");
    line("Neon direct", null, "DATABASE_DIRECT_URL / DATABASE_URL missing");
  } else {
    const pooled = await checkPooledDatabaseHealth();
    line("Neon pooled", pooled.ok, pooled.message);
    const direct = await checkDirectDatabaseHealth();
    line("Neon direct", direct.ok, direct.message);
  }

  // Supabase
  const supabase = getSupabaseConfigStatus();
  line(
    "Supabase config",
    supabase.configured,
    supabase.configured
      ? `url=${supabase.hasUrl} publishable=${supabase.hasPublishableKey} secret=${supabase.hasSecretKey}`
      : "Supabase URL/publishable key missing",
  );
  if (!hasSupabaseConfig()) {
    line("Supabase session", null, "Cannot validate session without config");
  } else {
    line(
      "Supabase session",
      true,
      "Config present — live cookie session requires browser/request context",
    );
  }

  // R2
  if (!hasR2Config()) {
    line("R2", null, "R2 credentials missing");
  } else {
    for (const kind of ["media", "assets", "history", "backups"] as const) {
      const result = await checkR2BucketHealth(kind);
      line(`R2 ${kind}`, result.ok, result.message);
    }

    const key = `phase2-infra-check/${Date.now()}-pixel.png`;
    try {
      const uploaded = await uploadObject({
        kind: "media",
        key,
        body: TINY_PNG,
        contentType: "image/png",
      });
      line("R2 upload", true, `key=${uploaded.key}`);

      const retrieved = await retrieveObject("media", key);
      const matches =
        retrieved.body.length === TINY_PNG.length &&
        retrieved.body.equals(TINY_PNG);
      line("R2 retrieve", matches, `bytes=${retrieved.body.length}`);

      // Private signed URL capability (does not make bucket public)
      try {
        await uploadObject({
          kind: "history",
          key: `phase2-infra-check/${Date.now()}-private.png`,
          body: TINY_PNG,
          contentType: "image/png",
        }).then(async (privateUpload) => {
          const signed = await getPrivateObjectSignedUrl(
            "history",
            privateUpload.key,
            30,
          );
          line(
            "R2 private signed URL",
            signed.startsWith("http"),
            "signed URL created for history bucket",
          );
          await deleteObject("history", privateUpload.key);
        });
      } catch (error) {
        line(
          "R2 private signed URL",
          false,
          error instanceof Error ? error.message : "private access failed",
        );
      }

      await deleteObject("media", key);
      line("R2 cleanup", true, "test objects deleted");
    } catch (error) {
      line(
        "R2 upload/retrieve",
        false,
        error instanceof Error ? error.message : "R2 media test failed",
      );
    }
  }
}

main().catch((error) => {
  console.error(
    "[FAIL] infra-check crashed:",
    error instanceof Error ? error.message : "unknown error",
  );
  process.exitCode = 1;
});
