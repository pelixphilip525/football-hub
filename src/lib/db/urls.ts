import { getServerEnv } from "@/lib/env";
import type { DatabaseRole } from "./routing";
import { DATABASE_ROLE_ENV } from "./routing";

function readEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value || undefined;
}

/** Pooled Neon URL for application queries. */
export function getPooledDatabaseUrl(): string {
  const env = getServerEnv();
  const url = env.DATABASE_URL ?? readEnv("DATABASE_URL");
  if (!url) {
    throw new Error("DATABASE_URL is not configured");
  }
  return url;
}

/** Direct/unpooled Neon URL for migrations (falls back to pooled if unset). */
export function getDirectDatabaseUrl(): string {
  const env = getServerEnv();
  const url =
    env.DATABASE_DIRECT_URL ??
    readEnv("DATABASE_DIRECT_URL") ??
    env.DATABASE_URL ??
    readEnv("DATABASE_URL");
  if (!url) {
    throw new Error("DATABASE_DIRECT_URL / DATABASE_URL is not configured");
  }
  return url;
}

/** Resolve connection URL for a logical role (optional physical split). */
export function getDatabaseUrlForRole(role: DatabaseRole): string {
  const specific = readEnv(DATABASE_ROLE_ENV[role]);
  if (specific) return specific;
  return getPooledDatabaseUrl();
}
