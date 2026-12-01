import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("migration generation baseline", () => {
  it("keeps Phase 2 SQL immutable and Phase 3 snapshot as generate baseline", () => {
    expect(existsSync("drizzle/0000_phase2_schemas.sql")).toBe(true);
    expect(existsSync("drizzle/0001_phase3_football_schema.sql")).toBe(true);
    expect(existsSync("drizzle/meta/0001_snapshot.json")).toBe(true);
    // Historical gap: Phase 2 was a custom bootstrap without 0000_snapshot.json.
    // Current incremental baseline is 0001_snapshot.json (authoritative for generate).
    expect(existsSync("drizzle/meta/0000_snapshot.json")).toBe(false);

    const journal = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8"));
    expect(journal.entries.map((e: { tag: string }) => e.tag)).toEqual([
      "0000_phase2_schemas",
      "0001_phase3_football_schema",
    ]);

    const phase3 = readFileSync("drizzle/0001_phase3_football_schema.sql", "utf8");
    expect(phase3).not.toMatch(/CREATE TABLE IF NOT EXISTS/i);
    expect(phase3).not.toMatch(/CREATE (?:UNIQUE )?INDEX IF NOT EXISTS/i);
    expect(phase3).not.toMatch(/\bTRUNCATE\b/i);
    expect(phase3).not.toMatch(/DROP TABLE/i);
    expect(phase3).not.toMatch(/CREATE TABLE "core"\."entity_registry"/i);
  });
});
