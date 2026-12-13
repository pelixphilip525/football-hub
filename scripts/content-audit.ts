import { openDatabaseTarget } from "../src/lib/db/target-client";
import { loadLocalEnv } from "../src/lib/env/load-local";

loadLocalEnv();

async function main() {
  const pooled = process.env.DATABASE_URL?.trim();
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  if (!pooled || !direct) process.exit(2);
  const primary = openDatabaseTarget({ kind: "primary", pooledUrl: pooled, directUrl: direct });
  try {
    const host = primary.identity.hostFingerprint.replace("-pooler", "");
    if (!host.startsWith("ep-blue-frog-bi1rmaxd") || primary.identity.databaseName !== "neondb") process.exit(2);
    const [row] = await primary.sql<Record<string, number>[]>`
      select
        (select count(*) from core.competitions where is_archived = false) as competitions,
        (select count(*) from core.teams where team_kind = 'club' and is_archived = false) as clubs,
        (select count(*) from core.teams where team_kind = 'national' and is_archived = false) as national_teams,
        (select count(*) from core.players where is_archived = false) as players,
        (select count(*) from core.coaches where is_archived = false) as coaches,
        (select count(*) from core.stadiums where is_archived = false) as stadiums,
        (select count(*) from matches.matches) as matches,
        (select count(*) from matches.matches where status = 'live') as live,
        (select count(*) from matches.matches where status = 'finished') as finished,
        (select count(*) from matches.matches where status = 'scheduled' and kickoff_at < now()) as past_scheduled,
        (select count(*) from matches.matches where status = 'scheduled' and kickoff_at >= now()) as future_scheduled,
        (select count(*) from matches.match_events) as events,
        (select count(*) from matches.match_lineups) as lineups,
        (select count(*) from history.transfers) as transfers,
        (select count(*) from core.media_assets) as media_assets,
        (select count(*) from core.entity_media) as media_links,
        (select count(*) from core.entity_media em where not exists (select 1 from core.media_assets a where a.id = em.media_asset_id)) as media_links_without_asset,
        (select count(*) from core.players p where not exists (select 1 from ingestion.external_entity_ids e where e.canonical_entity_id = p.entity_id and e.provider_code = 'wikidata')) as players_without_wikidata,
        (select count(*) from core.teams t where t.team_kind = 'club' and not exists (select 1 from core.entity_media em where em.entity_id = t.entity_id and em.role = 'crest')) as clubs_without_crest,
        (select count(*) from core.competitions c where not exists (select 1 from core.entity_media em where em.entity_id = c.entity_id and em.role = 'crest')) as competitions_without_logo
    `;
    console.log(JSON.stringify({ ok: true, readOnly: true, ...row }, null, 2));
  } finally {
    await primary.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "content_audit_failed";
  console.log(JSON.stringify({ ok: false, reason: message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]") }));
  process.exit(1);
});
