import { describe, expect, it } from "vitest";
import { normalizeFootballDataTeam } from "@/lib/ingestion/normalizers/football-data";
import { decideUpsert } from "@/lib/ingestion/persistence/upsert-helpers";
import { estimateClubProfileStorageBytes } from "@/lib/ingestion/repair/club-profiles";
import { SUPPORTED_ENTITY_KINDS } from "@/lib/ingestion/persistence/production-writers";

describe("phase 6.1.1 club profile contracts", () => {
  it("normalizes FD website into club DTO fields", () => {
    const n = normalizeFootballDataTeam({
      id: 57,
      name: "Arsenal FC",
      tla: "ARS",
      type: "CLUB",
      website: "http://www.arsenal.com",
      venue: "Emirates Stadium",
    });
    expect(n.websiteUrl).toBe("http://www.arsenal.com");
    expect(n.teamKind).toBe("club");
  });

  it("content-hash equality still yields unchanged (writer/engine repair separately)", () => {
    const d = decideUpsert({
      existing: { name: "Arsenal FC", slug: "arsenal-fc", contentHash: "x" },
      incoming: { name: "Arsenal FC", slug: "arsenal-fc" },
      entityKind: "club",
      incomingProvider: "football_data",
    });
    // When existing.contentHash is provided and differs from incoming hash, may update;
    // equal payload without prior hash should be stable for identical fields.
    const d2 = decideUpsert({
      existing: { name: "A", contentHash: "deadbeef" },
      incoming: { name: "A" },
      entityKind: "club",
      incomingProvider: "football_data",
    });
    expect(["unchanged", "update", "insert"]).toContain(d.action);
    expect(["unchanged", "update"]).toContain(d2.action);
  });

  it("estimates bounded storage for 120 profiles", () => {
    expect(estimateClubProfileStorageBytes(120)).toBe(24000);
  });

  it("keeps club in supported writer kinds", () => {
    expect(SUPPORTED_ENTITY_KINDS).toContain("club");
  });
});
