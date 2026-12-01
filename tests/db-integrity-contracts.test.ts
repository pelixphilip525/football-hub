import { describe, expect, it } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
import {
  apiCredentialRefs,
  apiQuotaGroups,
  entityRegistry,
  externalEntityIds,
  matchEvents,
  matches,
  playerMatchStatistics,
  playerSeasonMemberships,
  teams,
  userFavorites,
} from "@/lib/db/schema";
import { assertCredentialSchemaSupportsDynamicKeys } from "@/lib/api-management";

describe("database integrity contracts (Phase 3)", () => {
  it("keeps canonical registry + shared teams + temporal membership", () => {
    expect(getTableConfig(entityRegistry).schema).toBe("core");
    expect(getTableConfig(teams).columns.some((c) => c.name === "team_kind")).toBe(
      true,
    );
    expect(
      getTableConfig(playerSeasonMemberships).columns.some((c) => c.name === "end_date"),
    ).toBe(true);
  });

  it("enforces provider external id uniqueness shape and registry FK column", () => {
    const ext = getTableConfig(externalEntityIds);
    expect(ext.schema).toBe("ingestion");
    expect(ext.columns.some((c) => c.name === "canonical_entity_id")).toBe(true);
    expect(ext.columns.some((c) => c.name === "external_id")).toBe(true);
  });

  it("keeps match identity/event duplicate prevention columns", () => {
    expect(getTableConfig(matches).columns.some((c) => c.name === "home_team_id")).toBe(
      true,
    );
    expect(getTableConfig(matchEvents).columns.some((c) => c.name === "event_key")).toBe(
      true,
    );
  });

  it("keeps nullable match statistics and user ownership linkage", () => {
    const goals = getTableConfig(playerMatchStatistics).columns.find(
      (c) => c.name === "goals",
    );
    expect(goals?.notNull).toBe(false);
    expect(
      getTableConfig(userFavorites).columns.some((c) => c.name === "user_profile_id"),
    ).toBe(true);
  });

  it("supports shared account quota groups and credential activation/health", () => {
    assertCredentialSchemaSupportsDynamicKeys();
    expect(
      getTableConfig(apiQuotaGroups).columns.some((c) => c.name === "shared_allowance"),
    ).toBe(true);
    expect(
      getTableConfig(apiCredentialRefs).columns.some((c) => c.name === "is_enabled"),
    ).toBe(true);
    expect(getTableConfig(apiCredentialRefs).columns.some((c) => c.name === "health")).toBe(
      true,
    );
  });
});
