/**
 * Phase 6.2 integrity repair:
 * - Split Austrian Bundesliga from German Bundesliga (slug collision)
 * - Consolidate duplicate Saudi Pro League rows onto phase-6.1 canonical competition
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openDatabaseTarget } from "../src/lib/db/target-client";
import { assertPhase62Approval } from "./phase62/approvals";

async function main() {
  assertPhase62Approval("import");
  if (!process.argv.includes("--execute")) {
    console.log(JSON.stringify({ ok: false, message: "Pass --execute" }));
    process.exit(2);
  }

  const primary = openDatabaseTarget({
    kind: "primary",
    pooledUrl: process.env.DATABASE_URL!.trim(),
    directUrl: process.env.DATABASE_DIRECT_URL!.trim(),
  });

  try {
    const report = await primary.sql.begin(async (tx) => {
      const out: Record<string, unknown> = {};

      // --- German vs Austrian Bundesliga ---
      const de = await tx`
        select id, entity_id, slug, short_name, name
        from core.competitions
        where slug = 'bundesliga'
        limit 1
      `;
      if (!de[0]) throw new Error("German bundesliga slug row missing");
      const germanId = String(de[0].id);
      const germanEntityId = String(de[0].entity_id);

      // Restore German identity
      await tx`
        update core.competitions
        set short_name = 'BL1',
            name = 'Bundesliga',
            updated_at = now()
        where id = ${germanId}::uuid
      `;
      await tx`
        update core.entity_registry
        set display_name = 'Bundesliga',
            slug = 'bundesliga',
            updated_at = now()
        where id = ${germanEntityId}::uuid
      `;
      out.germanRestored = { id: germanId, shortName: "BL1" };

      // Find Austrian 2024 season currently hanging on german competition
      const atSeason = await tx`
        select cs.id, s.label
        from core.competition_seasons cs
        join core.seasons s on s.id = cs.season_id
        where cs.competition_id = ${germanId}::uuid
          and s.label = '2024'
        limit 1
      `;
      if (!atSeason[0]) {
        out.austrianSeason = "not_found_on_german_row";
      } else {
        // Create Austrian competition entity
        const atSlug = "austrian-bundesliga";
        const atName = "Austrian Bundesliga";
        const reg = await tx`
          insert into core.entity_registry (
            entity_kind, canonical_key, slug, display_name, status
          ) values (
            'competition', ${"competition:" + atSlug}, ${atSlug}, ${atName}, 'active'
          )
          on conflict (canonical_key) do update
            set display_name = excluded.display_name,
                updated_at = now()
          returning id
        `;
        const atEntityId = String(reg[0]!.id);
        const existingAt = await tx`
          select id from core.competitions where slug = ${atSlug} limit 1
        `;
        let atCompId: string;
        if (existingAt[0]) {
          atCompId = String(existingAt[0].id);
        } else {
          const country = await tx`
            select id from core.countries where iso2 = 'AT' limit 1
          `;
          const inserted = await tx`
            insert into core.competitions (
              entity_id, slug, name, short_name, competition_type, country_id, tier, is_featured
            ) values (
              ${atEntityId}::uuid,
              ${atSlug},
              ${atName},
              'AT1',
              'league',
              ${country[0] ? String(country[0].id) : null}::uuid,
              1,
              true
            )
            returning id
          `;
          atCompId = String(inserted[0]!.id);
        }

        // Re-point season to Austrian competition
        await tx`
          update core.competition_seasons
          set competition_id = ${atCompId}::uuid,
              updated_at = now()
          where id = ${String(atSeason[0].id)}::uuid
        `;

        // External mapping for AF 218 → Austrian entity
        const atEntity = await tx`
          select entity_id from core.competitions where id = ${atCompId}::uuid
        `;
        await tx`
          insert into ingestion.external_entity_ids (
            provider_code, entity_kind, external_id, canonical_entity_id
          ) values (
            'api_football', 'competition', '218', ${String(atEntity[0]!.entity_id)}::uuid
          )
          on conflict (provider_code, entity_kind, external_id) do update
            set canonical_entity_id = excluded.canonical_entity_id
        `;

        out.austrian = {
          competitionId: atCompId,
          seasonId: String(atSeason[0].id),
          participantsMoved: true,
        };
      }

      // Verify German 2026/27 still on germanId
      const deSeasons = await tx`
        select s.label, count(cp.id)::int as n
        from core.competition_seasons cs
        join core.seasons s on s.id = cs.season_id
        left join core.competition_participants cp on cp.competition_season_id = cs.id
        where cs.competition_id = ${germanId}::uuid
        group by s.label
      `;
      out.germanSeasonsAfter = deSeasons;

      // --- Saudi duplicate consolidation ---
      const saudiRows = await tx`
        select id, entity_id, slug, short_name, name
        from core.competitions
        where slug in ('pro-league', 'saudi-pro-league')
           or short_name = 'SPL'
        order by slug
      `;
      out.saudiBefore = saudiRows;

      const canonical = saudiRows.find((r) => String(r.slug) === "pro-league") ?? saudiRows[0];
      const duplicate = saudiRows.find((r) => String(r.slug) === "saudi-pro-league");
      if (canonical && duplicate && String(canonical.id) !== String(duplicate.id)) {
        // Move seasons from duplicate → canonical
        const moved = await tx`
          update core.competition_seasons
          set competition_id = ${String(canonical.id)}::uuid,
              updated_at = now()
          where competition_id = ${String(duplicate.id)}::uuid
          returning id
        `;
        // Remap external ids pointing at duplicate entity to canonical entity
        await tx`
          update ingestion.external_entity_ids
          set canonical_entity_id = ${String(canonical.entity_id)}::uuid
          where canonical_entity_id = ${String(duplicate.entity_id)}::uuid
        `;
        // Soft-archive duplicate competition (do not hard-delete)
        await tx`
          update core.competitions
          set is_archived = true,
              name = 'Saudi Pro League (duplicate archived)',
              updated_at = now()
          where id = ${String(duplicate.id)}::uuid
        `;
        await tx`
          update core.entity_registry
          set status = 'inactive',
              display_name = 'Saudi Pro League (duplicate archived)',
              updated_at = now()
          where id = ${String(duplicate.entity_id)}::uuid
        `;
        // Ensure canonical naming
        await tx`
          update core.competitions
          set name = 'Saudi Pro League',
              short_name = 'SPL',
              updated_at = now()
          where id = ${String(canonical.id)}::uuid
        `;
        out.saudiConsolidation = {
          canonicalId: String(canonical.id),
          duplicateId: String(duplicate.id),
          seasonsMoved: moved.length,
        };
      } else {
        out.saudiConsolidation = { skipped: true, reason: "no_duplicate_pair" };
      }

      const finalComps = await tx`
        select short_name, name, slug, is_archived
        from core.competitions
        order by slug
      `;
      const finalSeasons = await tx`
        select c.slug, c.short_name, s.label, count(cp.id)::int as participants
        from core.competition_seasons cs
        join core.competitions c on c.id = cs.competition_id
        join core.seasons s on s.id = cs.season_id
        left join core.competition_participants cp on cp.competition_season_id = cs.id
        group by c.slug, c.short_name, s.label
        order by c.slug, s.label
      `;
      out.after = { competitions: finalComps, seasons: finalSeasons };
      return out;
    });

    await writeFile(
      join(process.cwd(), "docs/ops/phase62-competition-identity-repair.json"),
      JSON.stringify({ ok: true, report }, null, 2),
    );
    console.log(JSON.stringify({ ok: true, report }, null, 2));
  } finally {
    await primary.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.stack ?? e.message : e);
  process.exit(1);
});
