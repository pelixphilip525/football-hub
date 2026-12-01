import { describe, expect, it } from "vitest";
import {
  DATABASE_SCHEMAS,
  createDb,
  resolveDatabaseRole,
  resolveDatabaseSchema,
} from "@/lib/db";
import { hasDatabaseConfig } from "@/lib/env";
import { checkPooledDatabaseHealth } from "@/lib/db/health";
import * as schema from "@/lib/db/schema";

describe("drizzle / database foundation", () => {
  it("maps entity families to logical schemas", () => {
    expect(resolveDatabaseRole("matches")).toBe("matches");
    expect(resolveDatabaseRole("external_entity_ids")).toBe("ingestion");
    expect(resolveDatabaseSchema("core")).toBe("core");
    expect(DATABASE_SCHEMAS.ingestion).toBe("ingestion");
    expect(DATABASE_SCHEMAS.app).toBe("app");
  });

  it("exports foundation and phase 3 schema tables", () => {
    expect(schema.entityRegistry).toBeTruthy();
    expect(schema.syncCheckpoints).toBeTruthy();
    expect(schema.infrastructureMeta).toBeTruthy();
    expect(schema.userProfiles).toBeTruthy();
    expect(schema.matches).toBeTruthy();
    expect(schema.teams).toBeTruthy();
    expect(schema.players).toBeTruthy();
    expect(schema.matchEvents).toBeTruthy();
    expect(schema.externalEntityIds).toBeTruthy();
    expect(schema.userFavorites).toBeTruthy();
  });

  it("initializes drizzle client when DATABASE_URL is set", () => {
    if (!hasDatabaseConfig()) {
      expect(hasDatabaseConfig()).toBe(false);
      return;
    }
    const db = createDb();
    expect(db).toBeTruthy();
    expect(typeof db.select).toBe("function");
  });

  it("connects to Neon with select now() when configured", async () => {
    if (!hasDatabaseConfig()) {
      console.warn("SKIP Neon connectivity — DATABASE_URL not configured");
      return;
    }
    const result = await checkPooledDatabaseHealth();
    expect(result.ok).toBe(true);
    expect(result.serverTime).toBeTruthy();
  });
});
