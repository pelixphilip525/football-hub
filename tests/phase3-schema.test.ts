import { describe, expect, it } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
import {
  competitions,
  entityRegistry,
  externalEntityIds,
  matchEvents,
  matches,
  playerMatchStatistics,
  playerSeasonMemberships,
  players,
  teams,
  transfers,
  userFavorites,
} from "@/lib/db/schema";
import { buildCursorPage } from "@/lib/db/repositories/pagination";
import { providerLookupSchema } from "@/lib/db/validation/common";

describe("phase 3 schema definitions", () => {
  it("keeps canonical entity registry and shared teams model", () => {
    const registry = getTableConfig(entityRegistry);
    const team = getTableConfig(teams);
    const player = getTableConfig(players);
    expect(registry.schema).toBe("core");
    expect(team.columns.some((c) => c.name === "team_kind")).toBe(true);
    expect(player.columns.some((c) => c.name === "date_of_birth")).toBe(true);
  });

  it("models temporal membership and high-volume match children", () => {
    const membership = getTableConfig(playerSeasonMemberships);
    const events = getTableConfig(matchEvents);
    expect(membership.columns.some((c) => c.name === "start_date")).toBe(true);
    expect(membership.columns.some((c) => c.name === "end_date")).toBe(true);
    expect(events.columns.some((c) => c.name === "event_key")).toBe(true);
    expect(events.columns.some((c) => c.name === "sequence")).toBe(true);
  });

  it("keeps match status and nullable statistics fields", () => {
    const match = getTableConfig(matches);
    const stats = getTableConfig(playerMatchStatistics);
    expect(match.columns.some((c) => c.name === "status")).toBe(true);
    expect(match.columns.some((c) => c.name === "kickoff_at")).toBe(true);
    const goals = stats.columns.find((c) => c.name === "goals");
    expect(goals?.notNull).toBe(false);
  });

  it("enforces provider lookup uniqueness shape", () => {
    const parsed = providerLookupSchema.parse({
      providerCode: "api_football",
      entityKind: "player",
      externalId: "123",
    });
    expect(parsed.providerCode).toBe("api_football");
    const ext = getTableConfig(externalEntityIds);
    expect(ext.schema).toBe("ingestion");
  });

  it("supports competition and transfer relations", () => {
    expect(getTableConfig(competitions).schema).toBe("core");
    expect(getTableConfig(transfers).schema).toBe("history");
    expect(getTableConfig(userFavorites).schema).toBe("app");
  });
});

describe("repository helpers", () => {
  it("paginates with cursors without loading full tables", () => {
    const items = Array.from({ length: 5 }, (_, i) => ({ id: `00000000-0000-4000-8000-00000000000${i}` }));
    const page = buildCursorPage(items, 3);
    expect(page.items).toHaveLength(3);
    expect(page.nextCursor).toBe(page.items[2]?.id);
  });

  it("rejects incomplete provider lookups", () => {
    expect(() =>
      providerLookupSchema.parse({ providerCode: "x", entityKind: "player" }),
    ).toThrow();
  });
});
