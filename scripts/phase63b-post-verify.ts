/**
 * Phase 6.3B post-import integrity + cached idempotency replay (no new API calls).
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { withExplicitDb } from "../src/lib/db/client";
import { batchInsertPlayers } from "../src/lib/ingestion/persistence/batch-player-insert";
import { createProductionPersistCanonical, slugify } from "../src/lib/ingestion/persistence/production-writers";
import { deterministicHash } from "../src/lib/ingestion/content-hash";

async function main() {
  const evidencePath = join(process.cwd(), "docs/ops/phase63b-import-evidence.json");
  const evidence = JSON.parse(await readFile(evidencePath, "utf8")) as Record<string, unknown>;
  const { primary, test } = openPrimaryAndTestTargets();
  try {
    const orphans = await primary.sql`
      select
        (select count(*)::int from core.player_nationalities pn
          where not exists (select 1 from core.players p where p.id = pn.player_id)) as orphan_player_nats,
        (select count(*)::int from core.coach_nationalities cn
          where not exists (select 1 from core.coaches c where c.id = cn.coach_id)) as orphan_coach_nats,
        (select count(*)::int from core.player_season_memberships m
          where not exists (select 1 from core.players p where p.id = m.player_id)
             or not exists (select 1 from core.teams t where t.id = m.team_id)) as orphan_memberships,
        (select count(*)::int from core.coach_appointments a
          where not exists (select 1 from core.coaches c where c.id = a.coach_id)
             or not exists (select 1 from core.teams t where t.id = a.team_id)) as orphan_appointments,
        (select count(*)::int from core.player_positions pp
          where not exists (select 1 from core.players p where p.id = pp.player_id)) as orphan_positions,
        (select count(*)::int from core.players p
          where not exists (select 1 from core.entity_registry e where e.id = p.entity_id)) as orphan_player_entities,
        (select count(*)::int from (
          select provider_code, entity_kind, external_id, count(*) as n
          from ingestion.external_entity_ids
          group by 1,2,3 having count(*) > 1
        ) d) as duplicate_external_mappings,
        (select count(*)::int from (
          select slug, count(*) as n from core.players group by slug having count(*) > 1
        ) d) as duplicate_player_slugs,
        (select count(*)::int from core.player_season_memberships
          where competition_season_id is not null) as memberships_with_season,
        (select count(*)::int from core.player_season_memberships
          where competition_season_id is null) as memberships_observation_only,
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from matches.match_scores
          where home_score_ft is not null and away_score_ft is not null) as scored,
        (select count(*)::int from core.club_profiles) as profiles,
        (select count(*)::int from core.teams t
          where t.team_kind = 'club'
            and not exists (select 1 from core.club_profiles p where p.team_id = t.id)) as missing_profiles
    `;

    const perClub = await primary.sql`
      select t.slug, t.name,
             count(distinct m.player_id)::int as players,
             count(distinct a.coach_id)::int as coaches
      from core.teams t
      left join core.player_season_memberships m on m.team_id = t.id
      left join core.coach_appointments a on a.team_id = t.id
      where t.slug in (
        'arsenal-fc','manchester-city-fc','liverpool-fc','real-madrid-cf',
        'fc-barcelona','fc-bayern-m-nchen','paris-saint-germain-fc','al-nassr'
      )
      group by t.slug, t.name
      order by t.slug
    `;

    // Idempotency: replay 5 Arsenal players from cached payload (no API)
    const cachePath = join(process.cwd(), ".tmp/phase63b-payloads/af_squad_42.json");
    let idempotency: Record<string, unknown> = { skipped: true };
    try {
      const cached = JSON.parse(await readFile(cachePath, "utf8")) as {
        data: Record<string, unknown>;
      };
      const response = (cached.data.response as Array<Record<string, unknown>>) ?? [];
      const playersRaw = (response[0]?.players as Array<Record<string, unknown>>) ?? [];
      const sample = playersRaw.slice(0, 5).map((p) => ({
        fullName: String(p.name ?? ""),
        displayName: String(p.name ?? ""),
        slug: `${slugify(String(p.name ?? ""))}-${String(p.id ?? "")}`,
        dateOfBirth: null as string | null,
        primaryPositionCode: p.position ? String(p.position) : null,
      }));
      const before = await primary.sql`select count(*)::int as n from core.players`;
      const beforeMaps = await primary.sql`
        select count(*)::int as n from ingestion.external_entity_ids where entity_kind = 'player'
      `;
      const batch = await batchInsertPlayers({ sql: primary.sql, rows: sample });
      const arsenal = await primary.sql`
        select id::text from core.teams where slug = 'arsenal-fc' limit 1
      `;
      const teamId = String(arsenal[0]?.id);
      let membershipUnchanged = 0;
      await withExplicitDb(primary.db, async () => {
        const { persistCanonical } = createProductionPersistCanonical({ sql: primary.sql });
        for (let i = 0; i < sample.length; i++) {
          const playerId = batch.playerIds[i];
          if (!playerId) continue;
          const membership = {
            playerId,
            teamId,
            startDate: "2026-12-02",
            shirtNumber: null,
            role: "player",
            endDate: null,
            competitionSeasonId: null,
          };
          const m = await persistCanonical({
            entityKind: "player_membership",
            merged: membership,
            contentHash: deterministicHash(membership),
            action: "insert",
          });
          if (m.ok && m.action === "unchanged") membershipUnchanged += 1;
        }
      });
      const after = await primary.sql`select count(*)::int as n from core.players`;
      const afterMaps = await primary.sql`
        select count(*)::int as n from ingestion.external_entity_ids where entity_kind = 'player'
      `;
      idempotency = {
        club: "arsenal",
        source: "cached_af_squad_42",
        sampleSize: sample.length,
        batchUnchanged: batch.unchanged,
        batchInserted: batch.insertedPlayers,
        batchFailed: batch.failed,
        playerCountBefore: Number(before[0]?.n),
        playerCountAfter: Number(after[0]?.n),
        playerDelta: Number(after[0]?.n) - Number(before[0]?.n),
        playerMapsBefore: Number(beforeMaps[0]?.n),
        playerMapsAfter: Number(afterMaps[0]?.n),
        membershipUnchanged,
        ok:
          batch.insertedPlayers === 0 &&
          batch.unchanged === sample.length &&
          Number(after[0]?.n) === Number(before[0]?.n),
      };
    } catch (e) {
      idempotency = {
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      };
    }

    const result = {
      orphans: orphans[0],
      perClubCoverage: perClub,
      idempotency,
      testIsolation: {
        primaryHost: primary.identity.hostFingerprint,
        testHost: test.identity.hostFingerprint,
        distinct: primary.identity.hostFingerprint !== test.identity.hostFingerprint,
      },
    };

    evidence.idempotency = idempotency;
    evidence.postVerify = result;
    await writeFile(evidencePath, JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
