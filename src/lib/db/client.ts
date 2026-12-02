import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";
import { getPooledDatabaseUrl } from "./urls";

export type Db = ReturnType<typeof createDb>;

let cached: Db | null = null;
/** Explicit target override — does not mutate process.env DATABASE_* globals. */
let explicitOverride: Db | null = null;

/** Create a Drizzle client using Neon's pooled HTTP driver. */
export function createDb(connectionString = getPooledDatabaseUrl()) {
  const sql = neon(connectionString);
  return drizzle(sql, { schema });
}

/** Shared app-runtime Drizzle instance (pooled), or explicit override when set. */
export function getDb(): Db {
  if (explicitOverride) return explicitOverride;
  if (!cached) {
    cached = createDb();
  }
  return cached;
}

export function resetDbCache() {
  cached = null;
}

/**
 * Run work against an explicit Drizzle client without mutating DATABASE_* env.
 * Nested calls restore the previous override (or none).
 */
export async function withExplicitDb<T>(db: Db, fn: () => Promise<T>): Promise<T> {
  const previous = explicitOverride;
  explicitOverride = db;
  try {
    return await fn();
  } finally {
    explicitOverride = previous;
  }
}
