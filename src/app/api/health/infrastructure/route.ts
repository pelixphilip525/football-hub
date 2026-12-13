import { NextResponse, type NextRequest } from "next/server";
import { getEnvHealthSummary, hasDatabaseConfig, hasR2Config } from "@/lib/env";
import { getSupabaseConfigStatus } from "@/lib/auth/config";
import {
  checkDirectDatabaseHealth,
  checkPooledDatabaseHealth,
} from "@/lib/db/health";
import { checkR2BucketHealth } from "@/lib/storage/health";

function isAuthorizedDeepProbe(request: NextRequest) {
  const expected = process.env.SYNC_WORKER_SECRET?.trim();
  if (!expected) return false;

  const header = request.headers.get("authorization");
  if (header?.startsWith("Bearer ")) {
    return header.slice("Bearer ".length) === expected;
  }

  const alt = request.headers.get("x-football-hub-worker-secret");
  return alt === expected;
}
sad
/**
 * Non-secret infrastructure summary.
 * Default response is cheap config booleans only.
 * Live Neon/R2 probes require SYNC_WORKER_SECRET (Authorization: Bearer …).
 */
export async function GET(request: NextRequest) {
  const summary = getEnvHealthSummary();
  const supabase = getSupabaseConfigStatus();
  const deep = request.nextUrl.searchParams.get("deep") === "1";
  const authorized = isAuthorizedDeepProbe(request);

  if (deep && !authorized) {
    return NextResponse.json(
      {
        ok: false,
        error: "Unauthorized deep probe",
        hint: "Provide Authorization: Bearer <SYNC_WORKER_SECRET>",
      },
      { status: 401 },
    );
  }

  const payload: Record<string, unknown> = {
    ok: true,
    phase: 2,
    env: summary,
    supabase,
    database: {
      configured: hasDatabaseConfig(),
      pooled: null,
      direct: null,
    },
    r2: {
      configured: hasR2Config(),
      buckets: [] as unknown[],
    },
    deepProbe: deep && authorized,
  };

  if (deep && authorized) {
    const database = payload.database as {
      configured: boolean;
      pooled: unknown;
      direct: unknown;
    };
    if (database.configured) {
      database.pooled = await checkPooledDatabaseHealth();
      database.direct = await checkDirectDatabaseHealth();
    }

    if (hasR2Config()) {
      payload.r2 = {
        configured: true,
        buckets: await Promise.all(
          (["media", "assets", "history", "backups"] as const).map((kind) =>
            checkR2BucketHealth(kind),
          ),
        ),
      };
    }
  }

  return NextResponse.json(payload);
}
