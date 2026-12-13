import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("migration generation baseline", () => {
  it("keeps Phase 2 SQL immutable and Phase 3 snapshot as generate baseline", () => {
    expect(existsSync("drizzle/0000_phase2_schemas.sql")).toBe(true);
    expect(existsSync("drizzle/0001_phase3_football_schema.sql")).toBe(true);
    expect(existsSync("drizzle/0002_phase14d_app_columns.sql")).toBe(true);
    expect(existsSync("drizzle/0003_phase16a2_operations.sql")).toBe(true);
    expect(existsSync("drizzle/meta/0001_snapshot.json")).toBe(true);
    expect(existsSync("drizzle/meta/0002_snapshot.json")).toBe(true);
    expect(existsSync("drizzle/meta/0003_snapshot.json")).toBe(true);
    // Historical gap: Phase 2 was a custom bootstrap without 0000_snapshot.json.
    // Current incremental baseline is 0001_snapshot.json (authoritative for generate).
    expect(existsSync("drizzle/meta/0000_snapshot.json")).toBe(false);

    const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8"));
    expect(journal.entries.map((e: { tag: string }) => e.tag)).toEqual([
      "0000_phase2_schemas",
      "0001_phase3_football_schema",
      "0002_phase14d_app_columns",
      "0003_phase16a2_operations",
    ]);

    const phase3 = readFileSync("drizzle/0001_phase3_football_schema.sql", "utf8");
    expect(phase3).not.toMatch(/CREATE TABLE IF NOT EXISTS/i);
    expect(phase3).not.toMatch(/CREATE (?:UNIQUE )?INDEX IF NOT EXISTS/i);
    expect(phase3).not.toMatch(/\bTRUNCATE\b/i);
    expect(phase3).not.toMatch(/DROP TABLE/i);
    expect(phase3).not.toMatch(/CREATE TABLE "core"\."entity_registry"/i);

    const phase14d = readFileSync("drizzle/0002_phase14d_app_columns.sql", "utf8");
    expect(phase14d).toMatch(/ADD COLUMN "description"/);
    expect(phase14d).toMatch(/ADD COLUMN "coach_id"/);
    expect(phase14d).toMatch(/ADD COLUMN "stadium_id"/);
    expect(phase14d).not.toMatch(/\bDROP\b/i);
    expect(phase14d).not.toMatch(/\bTRUNCATE\b/i);

    const phase16a2 = readFileSync("drizzle/0003_phase16a2_operations.sql", "utf8");
    expect(phase16a2).toMatch(/CREATE TABLE "system"\."collection_schedules"/);
    expect(phase16a2).not.toMatch(/\bDROP TABLE\b/i);
    expect(phase16a2).not.toMatch(/\bTRUNCATE\b/i);
  });
});
