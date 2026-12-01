import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";
import { getPooledDatabaseUrl } from "./urls";

export type Db = ReturnType<typeof createDb>;

let cached: Db | null = null;

/** Create a Drizzle client using Neon's pooled HTTP driver. */
export function createDb(connectionString = getPooledDatabaseUrl()) {
  const sql = neon(connectionString);
  return drizzle(sql, { schema });
}

/** Shared app-runtime Drizzle instance (pooled). */
export function getDb(): Db {
  if (!cached) {
    cached = createDb();
  }
  return cached;
}

export function resetDbCache() {
  cached = null;
}
