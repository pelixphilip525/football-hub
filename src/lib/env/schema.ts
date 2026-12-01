import { z } from "zod";

const optionalNonEmpty = z.string().trim().min(1).optional();
const optionalUrl = z.union([z.string().url(), z.literal("")]).optional();

/**
 * Server-side environment schema.
 * Validates presence/shape without logging secret values.
 */
export const serverEnvSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  NEXT_PUBLIC_APP_NAME: z.string().default("Football Hub"),
  NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),

  /** Neon pooled connection for app runtime. */
  DATABASE_URL: optionalNonEmpty,
  /** Neon direct/unpooled connection for migrations. */
  DATABASE_DIRECT_URL: optionalNonEmpty,

  /**
   * Isolated Neon branch (Phase 3.2 rehearsal only).
   * Must differ from DATABASE_* — never overwrite production URLs.
   */
  TEST_DATABASE_URL: optionalNonEmpty,
  TEST_DATABASE_DIRECT_URL: optionalNonEmpty,
  /** Expected Neon branch name for rehearsal documentation/gates. */
  TEST_NEON_BRANCH_NAME: z.string().trim().min(1).default("phase3-migration-test"),

  DATABASE_CORE_URL: optionalNonEmpty,
  DATABASE_MATCHES_URL: optionalNonEmpty,
  DATABASE_STATISTICS_URL: optionalNonEmpty,
  DATABASE_HISTORY_URL: optionalNonEmpty,
  DATABASE_SYSTEM_URL: optionalNonEmpty,

  NEXT_PUBLIC_SUPABASE_URL: optionalUrl,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: optionalNonEmpty,
  SUPABASE_SECRET_KEY: optionalNonEmpty,

  R2_ACCOUNT_ID: optionalNonEmpty,
  R2_ACCESS_KEY_ID: optionalNonEmpty,
  R2_SECRET_ACCESS_KEY: optionalNonEmpty,
  R2_ENDPOINT: optionalUrl,
  R2_MEDIA_BUCKET: z.string().default("football-hub-media"),
  R2_ASSETS_BUCKET: z.string().default("football-hub-assets"),
  R2_HISTORY_BUCKET: z.string().default("football-hub-history"),
  R2_BACKUP_BUCKET: z.string().default("football-hub-backups"),
  R2_MEDIA_PUBLIC_URL: optionalUrl,
  R2_ASSETS_PUBLIC_URL: optionalUrl,
  R2_PRIVATE_ACCESS_KEY_ID: optionalNonEmpty,
  R2_PRIVATE_SECRET_ACCESS_KEY: optionalNonEmpty,
  R2_MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(5_242_880),

  /**
   * Operational Neon storage budget in bytes (planning default 1 GiB).
   * Used by storage-gate helpers — not automatic deletion.
   */
  NEON_STORAGE_BUDGET_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(1_073_741_824),

  SYNC_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  SYNC_WORKER_SECRET: optionalNonEmpty,
  API_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
  API_MAX_RETRIES: z.coerce.number().int().nonnegative().default(3),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

/**
 * Credential env vars are intentionally omitted from `serverEnvSchema`.
 * Counts are dynamic (`*_KEY_01` … `*_KEY_N`); discovery lives in
 * `src/lib/api-management/credential-env.ts` so adding keys needs no schema change.
 */
export {
  discoverCredentialEnvSlots,
  listConfiguredCredentialSlots,
  listCredentialEnvProviders,
  registerCredentialEnvProvider,
  toCredentialRefDrafts,
} from "@/lib/api-management/credential-env";


export function hasDatabaseConfig(env: NodeJS.ProcessEnv = process.env) {
  return Boolean(env.DATABASE_URL?.trim() || env.DATABASE_CORE_URL?.trim());
}

export function hasSupabaseConfig(env: NodeJS.ProcessEnv = process.env) {
  return Boolean(
    env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
      env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim(),
  );
}

export function hasR2Config(env: NodeJS.ProcessEnv = process.env) {
  return Boolean(
    env.R2_ACCOUNT_ID?.trim() &&
      env.R2_ACCESS_KEY_ID?.trim() &&
      env.R2_SECRET_ACCESS_KEY?.trim() &&
      (env.R2_ENDPOINT?.trim() || env.R2_ACCOUNT_ID?.trim()),
  );
}
