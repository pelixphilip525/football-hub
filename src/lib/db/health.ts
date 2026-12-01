import { neon } from "@neondatabase/serverless";
import { getPooledDatabaseUrl, getDirectDatabaseUrl } from "./urls";

export type DatabaseHealthResult = {
  ok: boolean;
  mode: "pooled" | "direct";
  serverTime?: string;
  message: string;
};

async function runSelectNow(connectionString: string): Promise<string> {
  const sql = neon(connectionString);
  const rows = await sql`select now() as server_time`;
  const value = rows[0]?.server_time;
  return value ? String(value) : "";
}

/** Safe connectivity probe — read-only `select now()`. */
export async function checkPooledDatabaseHealth(): Promise<DatabaseHealthResult> {
  try {
    const serverTime = await runSelectNow(getPooledDatabaseUrl());
    return {
      ok: true,
      mode: "pooled",
      serverTime,
      message: "Pooled Neon connection OK",
    };
  } catch (error) {
    return {
      ok: false,
      mode: "pooled",
      message: error instanceof Error ? error.message : "Pooled connection failed",
    };
  }
}

export async function checkDirectDatabaseHealth(): Promise<DatabaseHealthResult> {
  try {
    const serverTime = await runSelectNow(getDirectDatabaseUrl());
    return {
      ok: true,
      mode: "direct",
      serverTime,
      message: "Direct Neon connection OK",
    };
  } catch (error) {
    return {
      ok: false,
      mode: "direct",
      message: error instanceof Error ? error.message : "Direct connection failed",
    };
  }
}
