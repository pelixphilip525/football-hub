import { describe, expect, it } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
import {
  bigintIdToString,
  jsonReplacer,
  parseBigintId,
  serializeForJson,
} from "@/lib/db/bigint";
import {
  evaluateStorageUsage,
  resolveStorageBudgetBytes,
  STORAGE_THRESHOLDS,
} from "@/lib/db/storage-budget";
import {
  decodeMatchCursor,
  encodeMatchCursor,
  matchCursorCondition,
  matchCursorFromRow,
} from "@/lib/db/repositories/match-cursors";
import { buildMatchFilterConditions } from "@/lib/db/repositories/matches";
import { buildCursorPage, SCOPED_LIST_HARD_LIMIT } from "@/lib/db/repositories/pagination";
import { matchEvents, matchStatusHistory, playerMatchStatistics } from "@/lib/db/schema";
import { serverEnvSchema } from "@/lib/env/schema";

describe("match SQL filters and cursors", () => {
  const teamA = "11111111-1111-4111-8111-111111111111";
  const teamB = "22222222-2222-4222-8222-222222222222";
  const seasonId = "33333333-3333-4333-8333-333333333333";

  it("builds SQL-level home, away, and either-team filters", () => {
    const home = buildMatchFilterConditions({
      limit: 20,
      homeTeamId: teamA,
    });
    const away = buildMatchFilterConditions({
      limit: 20,
      awayTeamId: teamB,
    });
    const either = buildMatchFilterConditions({
      limit: 20,
      teamId: teamA,
    });
    expect(home).toBeTruthy();
    expect(away).toBeTruthy();
    expect(either).toBeTruthy();
    // Drizzle SQL objects embed bound params; ensure filters construct without throw.
    expect(String(either)).toBeTruthy();
  });

  it("combines competition season, status, and date range filters", () => {
    const from = new Date("2026-01-01T00:00:00.000Z");
    const to = new Date("2026-12-31T23:59:59.000Z");
    const combined = buildMatchFilterConditions({
      limit: 20,
      competitionSeasonId: seasonId,
      status: "scheduled",
      from,
      to,
      homeTeamId: teamA,
      competitionId: "44444444-4444-4444-8444-444444444444",
    }, {
      competitionSeasonIds: [seasonId],
    });
    expect(combined).toBeTruthy();
  });

  it("supports upcoming, completed, and live windows", () => {
    const now = new Date("2026-06-01T12:00:00.000Z");
    expect(
      buildMatchFilterConditions({ limit: 10, window: "upcoming" }, { now }),
    ).toBeTruthy();
    expect(
      buildMatchFilterConditions({ limit: 10, window: "completed" }, { now }),
    ).toBeTruthy();
    expect(
      buildMatchFilterConditions({ limit: 10, window: "live" }, { now }),
    ).toBeTruthy();
  });

  it("encodes stable cursors for equal and nullable kickoffs", () => {
    const t = "2026-08-20T15:00:00.000Z";
    const a = encodeMatchCursor({ kickoffAt: t, id: teamA });
    const b = encodeMatchCursor({ kickoffAt: t, id: teamB });
    expect(a).not.toBe(b);
    expect(decodeMatchCursor(a)).toEqual({ kickoffAt: t, id: teamA });

    const nullCursor = matchCursorFromRow({ id: teamA, kickoffAt: null });
    expect(decodeMatchCursor(nullCursor).kickoffAt).toBeNull();
    expect(matchCursorCondition(nullCursor)).toBeTruthy();
    expect(matchCursorCondition(a)).toBeTruthy();
  });

  it("paginates with custom cursor extractor without duplicates at page boundary", () => {
    const kickoff = new Date("2026-08-20T15:00:00.000Z");
    const rows = [
      { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1", kickoffAt: kickoff },
      { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2", kickoffAt: kickoff },
      { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3", kickoffAt: kickoff },
      { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4", kickoffAt: null },
    ];
    const page = buildCursorPage(rows, 2, matchCursorFromRow);
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).toBe(matchCursorFromRow(page.items[1]!));
    const decoded = decodeMatchCursor(page.nextCursor!);
    expect(decoded.id).toBe(page.items[1]!.id);
    expect(decoded.kickoffAt).toBe(kickoff.toISOString());
  });
});

describe("bigint serialization safety", () => {
  it("rejects unsafe Number coercion paths and round-trips strings", () => {
    const big = "9007199254740993"; // > Number.MAX_SAFE_INTEGER
    expect(Number.isSafeInteger(Number(big))).toBe(false);
    expect(bigintIdToString(BigInt(big))).toBe(big);
    expect(parseBigintId(big).toString()).toBe(big);
    expect(() => JSON.stringify({ id: BigInt(big) })).toThrow();
    expect(serializeForJson({ id: BigInt(big) })).toBe(`{"id":"${big}"}`);
    expect(JSON.stringify({ id: BigInt(big) }, jsonReplacer)).toContain(big);
  });

  it("uses bigint mode for high-volume identity columns (not number)", () => {
    for (const table of [matchEvents, matchStatusHistory, playerMatchStatistics]) {
      const id = getTableConfig(table).columns.find((c) => c.name === "id");
      expect(id).toBeTruthy();
      expect(id?.getSQLType()).toBe("bigint");
    }
  });
});

describe("storage budget gates", () => {
  it("evaluates configurable thresholds without deletion semantics", () => {
    const budget = resolveStorageBudgetBytes(1_000_000);
    expect(evaluateStorageUsage(500_000, budget).level).toBe("ok");
    expect(
      evaluateStorageUsage(budget * STORAGE_THRESHOLDS.informational, budget).level,
    ).toBe("informational");
    expect(
      evaluateStorageUsage(budget * STORAGE_THRESHOLDS.warning, budget).level,
    ).toBe("warning");
    const restrict = evaluateStorageUsage(
      budget * STORAGE_THRESHOLDS.restrictBulkImports,
      budget,
    );
    expect(restrict.level).toBe("restrict_bulk_imports");
    expect(restrict.allowOptionalBulkImports).toBe(false);
    expect(restrict.allowNonessentialIngestion).toBe(true);
    const stop = evaluateStorageUsage(
      budget * STORAGE_THRESHOLDS.stopNonessentialIngestion,
      budget,
    );
    expect(stop.level).toBe("stop_nonessential_ingestion");
    expect(stop.allowNonessentialIngestion).toBe(false);
  });

  it("loads NEON_STORAGE_BUDGET_BYTES from env schema", () => {
    const parsed = serverEnvSchema.parse({
      NEON_STORAGE_BUDGET_BYTES: "2147483648",
    });
    expect(parsed.NEON_STORAGE_BUDGET_BYTES).toBe(2_147_483_648);
  });
});

describe("repository query bounds", () => {
  it("keeps scoped list hard limit bounded", () => {
    expect(SCOPED_LIST_HARD_LIMIT).toBeLessThanOrEqual(500);
    expect(SCOPED_LIST_HARD_LIMIT).toBeGreaterThan(0);
  });
});
