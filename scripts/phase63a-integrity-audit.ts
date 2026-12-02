/**
 * Phase 6.3A — read-only production integrity audit (no writes).
 * Competition collisions, Saudi duplicate, conflicts, league coverage.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import {
  COMPETITION_IDENTITY_EXAMPLES,
  buildCompetitionIdentity,
} from "../src/lib/ingestion/competition-identity";
import { PLAYER_COACH_CAPABILITY_MATRIX } from "../src/lib/ingestion/provider-capabilities";

async function main() {
  const primary = openDatabaseTarget({
    kind: "primary",
    pooledUrl: process.env.DATABASE_URL!.trim(),
    directUrl: process.env.DATABASE_DIRECT_URL!.trim(),
  });

  try {
    const baseline = await primary.sql`
      select
        (select count(*)::int from core.countries) as countries,
        (select count(*)::int from core.regions) as regions,
        (select count(*)::int from core.competitions) as competitions,
        (select count(*)::int from core.competitions where is_archived = false) as active_competitions,
        (select count(*)::int from core.competitions where is_archived = true) as archived_competitions,
        (select count(*)::int from core.competition_seasons) as competition_seasons,
        (select count(*)::int from core.teams where team_kind = 'club') as clubs,
        (select count(*)::int from core.club_profiles) as profiles,
        (select count(*)::int from core.stadiums) as stadiums,
        (select count(*)::int from core.competition_participants) as participants,
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from matches.match_scores
          where home_score_ft is not null and away_score_ft is not null) as scored,
        (select count(*)::int from ingestion.external_entity_ids) as external_ids,
        (select count(*)::int from ingestion.source_provenance) as provenance,
        (select count(*)::int from ingestion.data_conflicts) as conflicts,
        pg_database_size(current_database())::bigint as database_bytes
    `;

    const competitions = await primary.sql`
      select id::text, entity_id::text, slug, short_name, name, is_archived,
             country_id::text, competition_type, gender
      from core.competitions
      order by slug
    `;

    const seasons = await primary.sql`
      select c.slug, c.short_name, c.name, c.is_archived, s.label,
             count(cp.id)::int as participants
      from core.competition_seasons cs
      join core.competitions c on c.id = cs.competition_id
      join core.seasons s on s.id = cs.season_id
      left join core.competition_participants cp on cp.competition_season_id = cs.id
      group by c.slug, c.short_name, c.name, c.is_archived, s.label
      order by c.slug, s.label
    `;

    const saudi = competitions.filter(
      (c) =>
        String(c.slug) === "pro-league" ||
        String(c.slug) === "saudi-pro-league" ||
        (String(c.short_name) === "SPL" &&
          (String(c.slug).includes("saudi") || String(c.slug) === "pro-league")),
    );

    const saudiSeasons = seasons.filter(
      (s) => String(s.slug) === "pro-league" || String(s.slug) === "saudi-pro-league",
    );

    const saudiMappings = await primary.sql`
      select e.provider_code, e.entity_kind, e.external_id, e.canonical_entity_id::text,
             c.slug, c.is_archived
      from ingestion.external_entity_ids e
      left join core.competitions c on c.entity_id = e.canonical_entity_id
      where e.entity_kind = 'competition'
        and (
          e.external_id = '307'
          or c.slug in ('pro-league', 'saudi-pro-league')
          or c.short_name = 'SPL'
        )
    `;

    const conflicts = await primary.sql`
      select id::text, entity_kind, canonical_entity_id::text, field_name, status,
             left_provider, right_provider,
             left(coalesce(left_value::text, ''), 200) as left_value,
             left(coalesce(right_value::text, ''), 200) as right_value,
             left(coalesce(resolution::text, ''), 200) as resolution
      from ingestion.data_conflicts
      order by created_at
      limit 20
    `;

    const candidateClubs = [
      "Arsenal",
      "Manchester City",
      "Liverpool",
      "Real Madrid",
      "Barcelona",
      "Bayern Munich",
      "Paris Saint-Germain",
      "Al Nassr",
    ];
    const clubRows = await primary.sql`
      select t.id::text, t.slug, t.name, t.country_id::text
      from core.teams t
      where t.team_kind = 'club'
        and (
          t.name ilike any(${candidateClubs.map((n) => `%${n}%`)})
          or t.slug ilike any(${candidateClubs.map((n) => `%${n.toLowerCase().replace(/\s+/g, "-")}%`)})
        )
      order by t.name
    `;

    const nameSlugGroups = new Map<string, Array<(typeof competitions)[number]>>();
    for (const c of competitions) {
      if (c.is_archived) continue;
      const base = String(c.slug).replace(/-[a-z]{2}$/i, "");
      const key = base.includes("bundesliga")
        ? "bundesliga"
        : String(c.name).toLowerCase();
      const list = nameSlugGroups.get(key) ?? [];
      list.push(c);
      nameSlugGroups.set(key, list);
    }

    const coverageNotes = seasons.map((s) => {
      const participants = Number(s.participants);
      let note = "verified_provider_backed_count";
      let unverified = false;
      if (String(s.slug) === "premiership" && String(s.label) === "2024" && participants === 15) {
        note =
          "Scottish Premiership 2024/25 historically involves promotion/relegations and playoffs; 12-team league can show >12 distinct clubs across a calendar year in AF season=2024 payloads — unverified without stage membership metadata";
        unverified = true;
      }
      if (String(s.slug) === "jupiler-pro-league" && participants === 17) {
        note =
          "Belgian top flight size varies by season/format; 17 may reflect provider season roster — unverified against official league size";
        unverified = true;
      }
      if (String(s.slug) === "pro-league" && String(s.label) === "2026" && participants === 0) {
        note =
          "Empty by design: AF free plan blocked 2025/2026 teams; 2024 roster imported separately";
      }
      if (String(s.slug) === "premier-league" && String(s.label) === "2024/25" && participants === 20) {
        note = "Historical PL participation repaired in Phase 6.2 from match-derived clubs";
      }
      return {
        competitionSlug: String(s.slug),
        shortName: s.short_name != null ? String(s.short_name) : null,
        seasonLabel: String(s.label),
        participants,
        note,
        unverified,
      };
    });

    const identityPlan = {
      rootCause:
        "persistCompetition used canonicalKey=competition:${slug} and presentation slug=slugify(name). Austrian and German 'Bundesliga' shared slug 'bundesliga', causing upsert onto the German competition UUID.",
      saudiRootCause:
        "Phase 6.1 created slug pro-league from AF display name 'Pro League'; Phase 6.2 follow-up created saudi-pro-league from AF_SAUDI.name — duplicate competition rows; later archived duplicate and moved 2024 season onto canonical pro-league.",
      codeFix:
        "src/lib/ingestion/competition-identity.ts + persistCompetition now build country/association-qualified canonical keys and conflict on cross-entity presentation slug reuse.",
      productionCorrectionPlan: {
        status: "dry_run_only",
        steps: [
          "Already applied in Phase 6.2 repair: German BL1 restored; Austrian split; Saudi duplicate archived — do not re-merge.",
          "Optional future: migrate registry canonical_key from competition:pro-league to competition:sa:league:male:saudi-pro-league without changing competition UUID.",
          "Optional future: ensure AF external_id 307 maps only to active Saudi competition entity.",
          "Do not delete archived saudi-pro-league row.",
          "Do not auto-resolve data_conflicts without field-level evidence.",
        ],
        preserveUuids: true,
      },
      examples: COMPETITION_IDENTITY_EXAMPLES,
      regressionVectors: [
        buildCompetitionIdentity({
          name: "Bundesliga",
          competitionType: "league",
          countryIso2: "DE",
        }),
        buildCompetitionIdentity({
          name: "Bundesliga",
          competitionType: "league",
          countryIso2: "AT",
        }),
      ],
    };

    const phase63bPlan = {
      ceilingsProposed: {
        maxExternalRequests: 30,
        maxIngestionRecords: 1000,
        maxStorageBytes: 5 * 1024 * 1024,
      },
      candidateClubs: clubRows.map((r) => ({
        id: String(r.id),
        slug: String(r.slug),
        name: String(r.name),
      })),
      missingCandidates: candidateClubs.filter(
        (name) =>
          !clubRows.some(
            (r) =>
              String(r.name).toLowerCase().includes(name.toLowerCase()) ||
              String(r.slug).includes(name.toLowerCase().replace(/\s+/g, "-")),
          ),
      ),
      recommendedSeasonStrategy:
        "Prefer Football-Data.org current squads where free-tier allows; otherwise AF season 2024 historical squads labeled as 2024 only; Wikidata enrichment for DOB/nationality. Do not claim 2026 roster completeness on free AF.",
      estimatedCosts: {
        clubs: 8,
        playersPerClubApprox: 25,
        coachesPerClubApprox: 1,
        expectedPlayers: 200,
        expectedCoaches: 8,
        expectedMemberships: 200,
        expectedApiRequests: "12–28 depending on provider mix and cache",
        expectedRecords: "450–900 including nationalities/mappings/provenance",
        expectedStorageBytes: "1–3 MiB",
      },
      requiredApprovalsFor63b: [
        "OWNER_PHASE63B_API_OK for live football API requests",
        "OWNER_PHASE63B_IMPORT_OK for production player/coach writes",
        "OWNER_BACKUP_UPLOAD_APPROVAL=YES for post-import backup (if required)",
      ],
    };

    const report = {
      phase: "6.3a",
      auditedAt: new Date().toISOString(),
      productionWrites: 0,
      liveApiRequests: 0,
      baseline: Object.fromEntries(
        Object.entries(baseline[0] ?? {}).map(([k, v]) => [k, Number(v)]),
      ),
      competitions,
      seasons,
      saudiDuplicate: {
        rows: saudi,
        seasons: saudiSeasons,
        mappings: saudiMappings,
        activeCanonicalSlug: "pro-league",
        archivedSlug: "saudi-pro-league",
      },
      conflicts,
      conflictInterpretation: {
        count: conflicts.length,
        note: "Inspect left/right provider values; do not mark resolved in this phase",
      },
      leagueCoverage: coverageNotes,
      competitionIdentity: identityPlan,
      providerCapabilities: PLAYER_COACH_CAPABILITY_MATRIX,
      phase63bPlan,
    };

    const outDir = join(process.cwd(), "docs", "ops");
    await mkdir(outDir, { recursive: true });
    await writeFile(
      join(outDir, "phase63a-integrity-audit.json"),
      JSON.stringify(report, null, 2),
    );

    // Seed planning evidence skeleton (completed after restore + benchmarks)
    let restoreEvidence: Record<string, unknown> | null = null;
    try {
      restoreEvidence = JSON.parse(
        await readFile(join(outDir, "phase63a-phase62-restore-evidence.json"), "utf8"),
      ) as Record<string, unknown>;
    } catch {
      restoreEvidence = null;
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          baseline: report.baseline,
          saudiActive: saudi.filter((s) => !s.is_archived).map((s) => s.slug),
          saudiArchived: saudi.filter((s) => s.is_archived).map((s) => s.slug),
          conflicts: conflicts.length,
          candidateClubsFound: clubRows.length,
          restoreEvidencePresent: Boolean(restoreEvidence),
          evidence: "docs/ops/phase63a-integrity-audit.json",
        },
        null,
        2,
      ),
    );
  } finally {
    await primary.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
