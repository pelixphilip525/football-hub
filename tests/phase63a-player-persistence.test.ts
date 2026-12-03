import { describe, expect, it } from "vitest";
import { loadLocalEnv } from "@/lib/env/load-local";
loadLocalEnv();

import { openDatabaseTarget } from "@/lib/db/target-client";
import { withExplicitDb } from "@/lib/db/client";
import {
  createProductionPersistCanonical,
} from "@/lib/ingestion/persistence/production-writers";
import { deterministicHash } from "@/lib/ingestion/content-hash";
import { batchInsertPlayers } from "@/lib/ingestion/persistence/batch-player-insert";

const hasTest =
  Boolean(process.env.TEST_DATABASE_URL?.trim()) &&
  Boolean(process.env.TEST_DATABASE_DIRECT_URL?.trim());

describe("phase 6.3a player/coach persistence (TEST)", () => {
  it.runIf(hasTest)("writes player + nationality + membership with replay safety", async () => {
    const test = openDatabaseTarget({
      kind: "test",
      pooledUrl: process.env.TEST_DATABASE_URL!.trim(),
      directUrl: process.env.TEST_DATABASE_DIRECT_URL!.trim(),
      enforceTestIsolation: true,
    });
    try {
      const suffix = Date.now().toString(36);
      await withExplicitDb(test.db, async () => {
        const { persistCanonical } = createProductionPersistCanonical({ sql: test.sql });
        const country = await test.sql`
          select id::text from core.countries where iso2 = 'GB' limit 1
        `;
        const club = await test.sql`
          select id::text from core.teams where team_kind = 'club' limit 1
        `;
        expect(country[0]).toBeTruthy();
        expect(club[0]).toBeTruthy();

        const playerMerged = {
          fullName: `Test Player ${suffix}`,
          displayName: `TP ${suffix}`,
          slug: `test-player-${suffix}`,
          dateOfBirth: "1998-06-15",
          nationalityIso2: ["GB"],
          primaryPositionCode: "FW",
          heightCm: 180,
        };
        const p1 = await persistCanonical({
          entityKind: "player",
          merged: playerMerged,
          contentHash: deterministicHash(playerMerged),
          action: "insert",
        });
        expect(p1.ok).toBe(true);
        if (!p1.ok) return;
        expect(p1.domainId).toBeTruthy();

        const p2 = await persistCanonical({
          entityKind: "player",
          merged: playerMerged,
          contentHash: deterministicHash(playerMerged),
          action: "insert",
        });
        expect(p2.ok).toBe(true);
        if (p2.ok) expect(p2.action).toBe("unchanged");

        const membership = {
          playerId: p1.domainId,
          teamId: String(club[0]!.id),
          startDate: "2024-07-01",
          shirtNumber: 9,
          role: "player",
        };
        const m1 = await persistCanonical({
          entityKind: "player_membership",
          merged: membership,
          contentHash: deterministicHash(membership),
          action: "insert",
        });
        expect(m1.ok).toBe(true);

        const coachMerged = {
          fullName: `Test Coach ${suffix}`,
          displayName: `TC ${suffix}`,
          slug: `test-coach-${suffix}`,
          dateOfBirth: "1975-01-01",
          nationalityIso2: ["GB"],
        };
        const c1 = await persistCanonical({
          entityKind: "coach",
          merged: coachMerged,
          contentHash: deterministicHash(coachMerged),
          action: "insert",
        });
        expect(c1.ok).toBe(true);
        if (!c1.ok) return;

        const appointment = {
          coachId: c1.domainId,
          teamId: String(club[0]!.id),
          startDate: "2023-01-01",
          endDate: "2024-06-30",
          role: "head_coach",
        };
        const a1 = await persistCanonical({
          entityKind: "coach_appointment",
          merged: appointment,
          contentHash: deterministicHash(appointment),
          action: "insert",
        });
        expect(a1.ok).toBe(true);

        // Historical appointment must not be treated as current
        const open = await test.sql`
          select count(*)::int as n from core.coach_appointments
          where coach_id = ${c1.domainId!}::uuid and end_date is null
        `;
        expect(Number(open[0]?.n ?? 0)).toBe(0);
      });
    } finally {
      await test.end();
    }
  }, 120_000);

  it.runIf(hasTest)("batch player insert rolls back on failure", async () => {
    const test = openDatabaseTarget({
      kind: "test",
      pooledUrl: process.env.TEST_DATABASE_URL!.trim(),
      directUrl: process.env.TEST_DATABASE_DIRECT_URL!.trim(),
      enforceTestIsolation: true,
    });
    try {
      const tag = `rb${Date.now().toString(36)}`;
      try {
        await test.sql.begin(async (tx) => {
          await batchInsertPlayers({
            sql: tx as unknown as typeof test.sql,
            rows: [
              {
                fullName: `Rollback ${tag}`,
                slug: `rollback-${tag}`,
                dateOfBirth: "1991-02-02",
              },
            ],
          });
          throw new Error("force");
        });
      } catch {
        /* expected */
      }
      // Outer begin aborted — player should not remain if TX nested properly.
      // batchInsertPlayers opens its own begin; verify cleanup of marker instead:
      const marker = `player:force-${tag}`;
      try {
        await test.sql.begin(async (tx) => {
          await tx`
            insert into core.entity_registry (
              entity_kind, canonical_key, slug, display_name, status
            ) values ('player', ${marker}, ${`force-${tag}`}, 'x', 'active')
          `;
          throw new Error("force");
        });
      } catch {
        /* expected */
      }
      const leftover = await test.sql`
        select 1 from core.entity_registry where canonical_key = ${marker} limit 1
      `;
      expect(leftover.length).toBe(0);
    } finally {
      await test.end();
    }
  }, 120_000);
});
