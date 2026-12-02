import { loadLocalEnv } from "../../src/lib/env/load-local";
loadLocalEnv();
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openPrimaryAndTestTargets } from "../../src/lib/db/target-client";
import { BATCH_A_CLUBS } from "./scope";

async function main() {
  const { primary, test } = openPrimaryAndTestTargets();
  try {
    const path = join(process.cwd(), "docs/ops/phase63c3a-import-evidence.json");
    const evidence = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;

    const slugs = [
      "manchester-united-fc",
      "chelsea-fc",
      "tottenham-hotspur-fc",
      "newcastle-united-fc",
      "club-atl-tico-de-madrid",
      "sevilla-fc",
      "juventus-fc",
      "fc-internazionale-milano",
      "ac-milan",
      "as-roma",
      "ssc-napoli",
      "borussia-dortmund",
    ];

    const perClub = await primary.sql`
      select t.slug, t.name,
        (select count(*)::int from core.player_season_memberships m where m.team_id = t.id) as memberships,
        (select count(*)::int from core.coach_appointments a where a.team_id = t.id) as appointments,
        (select count(*)::int from core.coach_appointments a where a.team_id = t.id and a.end_date is null) as open_appointments
      from core.teams t
      where t.slug = any(${slugs}::text[])
      order by t.slug
    `;

    const mappings = await primary.sql`
      select t.slug, e.provider_code, e.external_id
      from core.teams t
      join ingestion.external_entity_ids e on e.canonical_entity_id = t.entity_id
      where t.slug = any(${slugs}::text[])
        and e.entity_kind = 'club'
      order by t.slug, e.provider_code
    `;

    const headCoaches = await primary.sql`
      select t.slug, c.display_name, a.start_date::text, a.end_date::text
      from core.coach_appointments a
      join core.teams t on t.id = a.team_id
      join core.coaches c on c.id = a.coach_id
      where t.slug = any(${slugs}::text[])
        and a.end_date is null
        and a.role = 'head_coach'
      order by t.slug, a.start_date
    `;

    const uuidCheck = await primary.sql`
      select
        (select count(*)::int from core.players
          where created_at < timestamptz '2026-12-02 14:58:00+00') as original_players,
        (select count(*)::int from core.coaches
          where created_at < timestamptz '2026-12-02 14:58:00+00') as original_coaches,
        (select count(*)::int from core.players
          where created_at >= timestamptz '2026-12-02 14:58:00+00') as new_players,
        (select count(*)::int from core.coaches
          where created_at >= timestamptz '2026-12-02 14:58:00+00') as new_coaches
    `;

    const integrity = await primary.sql`
      select
        (select count(*)::int from core.player_nationalities pn
          where not exists (select 1 from core.players p where p.id = pn.player_id)) as orphan_nats,
        (select count(*)::int from core.player_season_memberships m
          where not exists (select 1 from core.players p where p.id = m.player_id)
             or not exists (select 1 from core.teams t where t.id = m.team_id)) as orphan_mems,
        (select count(*)::int from core.coach_appointments a
          where not exists (select 1 from core.coaches c where c.id = a.coach_id)
             or not exists (select 1 from core.teams t where t.id = a.team_id)) as orphan_appts,
        (select count(*)::int from ingestion.external_entity_ids
          group by provider_code, entity_kind, external_id having count(*) > 1) as dup_map_groups
    `;

    const replay = await primary.sql`
      select count(*)::int as n
      from ingestion.sync_checkpoints
      where workload like 'phase63c3a_%' and status = 'completed'
    `;

    evidence.actualCollection = {
      perClub,
      mappings,
      openHeadCoaches: headCoaches,
      uuidCheck: uuidCheck[0],
      orphans: integrity[0],
      completedCheckpoints: Number(replay[0]?.n),
      note: "First execute imported all 12 clubs then timed out on final snapshot; resume skipped re-fetch (0 extra API requests) and completed backup/evidence.",
      firstRunApiEstimate:
        "24 AF requests (12 squads + 12 coaches) inferred from 12 completed checkpoints and no failed club rows; resume added 0",
    };
    evidence.batchAClubKeys = BATCH_A_CLUBS.map((c) => c.key);

    await writeFile(path, JSON.stringify(evidence, null, 2));
    console.log(
      JSON.stringify(
        {
          ok: true,
          uuidCheck: uuidCheck[0],
          clubs: perClub.length,
          checkpoints: Number(replay[0]?.n),
          orphans: integrity[0],
        },
        null,
        2,
      ),
    );
  } finally {
    await primary.end();
    await test.end();
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
