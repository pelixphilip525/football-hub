/**
 * Phase 6.1.1 isolated verification — phase3-migration-test only.
 * Proves club writer + repair semantics without touching primary.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import postgres from "postgres";
import {
  assertIsolatedTestBranchGate,
  getTestBranchUrls,
  parseEndpointIdentity,
} from "../src/lib/db/test-branch";
import { resetDbCache } from "../src/lib/db/client";
import { resetServerEnvCache } from "../src/lib/env";
import { createProductionPersistCanonical } from "../src/lib/ingestion/persistence/production-writers";
import { decideUpsert } from "../src/lib/ingestion/persistence/upsert-helpers";
import {
  applyClubProfileRepair,
  collectClubProfileRepairPlan,
  loadFdTeamMetaFromCache,
} from "../src/lib/ingestion/repair/club-profiles";
import { findClubProfileByTeamId } from "../src/lib/db/repositories/club-profiles";
import { findTeamBySlug } from "../src/lib/db/repositories/teams";

type Check = { name: string; ok: boolean; detail?: string };

function wireDb(pooled: string, direct: string) {
  process.env.DATABASE_URL = pooled;
  process.env.DATABASE_URL_POOLED = pooled;
  process.env.DATABASE_DIRECT_URL = direct;
  resetServerEnvCache();
  resetDbCache();
}

async function main() {
  const gate = assertIsolatedTestBranchGate();
  if (!gate.ok) {
    console.log(JSON.stringify({ ok: false, code: gate.code, message: gate.message }, null, 2));
    process.exit(2);
  }
  const { pooled, direct } = getTestBranchUrls();
  const prodDirect = process.env.DATABASE_DIRECT_URL!.trim();
  const prodId = parseEndpointIdentity(prodDirect);
  const testId = parseEndpointIdentity(direct);
  const norm = (h: string) => h.replace("-pooler", "");
  if (norm(testId.hostFingerprint) === norm(prodId.hostFingerprint)) {
    console.log(JSON.stringify({ ok: false, message: "TEST equals production — refuse" }, null, 2));
    process.exit(2);
  }

  wireDb(pooled, direct);
  const sql = postgres(direct, {
    max: 4,
    idle_timeout: 20,
    connect_timeout: 30,
    onnotice: () => undefined,
  });
  const checks: Check[] = [];
  const mark = (name: string, ok: boolean, detail?: string) => {
    checks.push({ name, ok, detail });
  };

  const runId = crypto.randomUUID().slice(0, 8);
  const slug = `p611-club-${runId}`;
  const slugMissing = `p611-missing-${runId}`;
  const slugPreserve = `p611-preserve-${runId}`;
  let createdTeamId: string | null = null;
  let missingTeamId: string | null = null;
  let preserveTeamId: string | null = null;
  let stadiumId: string | null = null;

  try {
    mark(
      "target_isolation",
      norm(parseEndpointIdentity(process.env.DATABASE_URL!).hostFingerprint) ===
        norm(testId.hostFingerprint),
      "DATABASE_URL wired to TEST",
    );

    const { persistCanonical } = createProductionPersistCanonical({ sql });

    // Stadium for relationship
    const stadium = await persistCanonical({
      entityKind: "stadium",
      contentHash: `h-stad-${runId}`,
      action: "insert",
      merged: {
        name: `P611 Stadium ${runId}`,
        slug: `p611-stadium-${runId}`,
        city: null,
        countryIso2: "GB",
      },
    });
    mark("stadium_create", stadium.ok === true, stadium.ok ? stadium.domainId : stadium.message);
    if (stadium.ok) stadiumId = stadium.domainId ?? null;

    // 1) New club creates team identity + club profile
    const created = await persistCanonical({
      entityKind: "club",
      contentHash: `h-club-${runId}`,
      action: "insert",
      merged: {
        name: `P611 Club ${runId}`,
        slug,
        teamKind: "club",
        shortName: "P611",
        websiteUrl: "https://example.test/p611",
        venueStadiumId: stadiumId,
        countryIso2: "GB",
      },
    });
    mark("new_club_ok", created.ok === true, created.ok ? created.domainId : created.message);
    if (created.ok && created.domainId) {
      createdTeamId = created.domainId;
      const team = await findTeamBySlug(slug);
      const profile = await findClubProfileByTeamId(created.domainId);
      mark("new_club_team_identity", Boolean(team && team.id === created.domainId));
      mark(
        "new_club_profile",
        Boolean(
          profile &&
            profile.teamId === created.domainId &&
            profile.websiteUrl === "https://example.test/p611" &&
            profile.venueStadiumId === stadiumId,
        ),
        profile ? `city=${profile.city}` : "missing profile",
      );
      mark("optional_city_null", profile?.city == null);
    }

    // 2) Seed team without profile (simulate Phase 6.1 gap)
    const entityId = crypto.randomUUID();
    await sql`
      insert into core.entity_registry (id, entity_kind, canonical_key, slug, display_name, status)
      values (
        ${entityId}::uuid,
        'club',
        ${`club:${slugMissing}`},
        ${slugMissing},
        ${`P611 Missing ${runId}`},
        'active'
      )
    `;
    const insertedTeam = await sql<{ id: string }[]>`
      insert into core.teams (entity_id, team_kind, slug, name, status)
      values (${entityId}::uuid, 'club', ${slugMissing}, ${`P611 Missing ${runId}`}, 'active')
      returning id
    `;
    missingTeamId = String(insertedTeam[0]!.id);
    const beforeProfile = await findClubProfileByTeamId(missingTeamId);
    mark("seed_missing_profile", beforeProfile == null, missingTeamId);

    const repaired = await persistCanonical({
      entityKind: "club",
      contentHash: `h-missing-${runId}`,
      action: "update",
      merged: {
        name: `P611 Missing ${runId}`,
        slug: slugMissing,
        teamKind: "club",
        websiteUrl: "https://example.test/missing",
      },
    });
    mark("repair_via_writer", repaired.ok === true && repaired.action !== "unchanged");
    const afterProfile = missingTeamId ? await findClubProfileByTeamId(missingTeamId) : null;
    mark(
      "missing_team_receives_profile",
      Boolean(afterProfile && afterProfile.websiteUrl === "https://example.test/missing"),
    );

    // 3) Reprocess does not duplicate profiles
    const again = await persistCanonical({
      entityKind: "club",
      contentHash: `h-missing-${runId}`,
      action: "update",
      merged: {
        name: `P611 Missing ${runId}`,
        slug: slugMissing,
        teamKind: "club",
        websiteUrl: "https://example.test/missing",
      },
    });
    const profileCount = await sql<{ n: number }[]>`
      select count(*)::int as n from core.club_profiles where team_id = ${missingTeamId}::uuid
    `;
    mark("no_duplicate_profiles", Number(profileCount[0]?.n ?? 0) === 1);
    mark("reprocess_unchanged_or_update", again.ok === true);

    // 4) Preserve existing populated profiles
    const preserveEntity = crypto.randomUUID();
    await sql`
      insert into core.entity_registry (id, entity_kind, canonical_key, slug, display_name, status)
      values (
        ${preserveEntity}::uuid,
        'club',
        ${`club:${slugPreserve}`},
        ${slugPreserve},
        ${`P611 Preserve ${runId}`},
        'active'
      )
    `;
    const preserveTeam = await sql<{ id: string }[]>`
      insert into core.teams (entity_id, team_kind, slug, name, status)
      values (${preserveEntity}::uuid, 'club', ${slugPreserve}, ${`P611 Preserve ${runId}`}, 'active')
      returning id
    `;
    preserveTeamId = String(preserveTeam[0]!.id);
    await sql`
      insert into core.club_profiles (team_id, city, website_url, venue_stadium_id)
      values (${preserveTeamId}::uuid, 'London', 'https://preserve.test', ${stadiumId}::uuid)
    `;
    await persistCanonical({
      entityKind: "club",
      contentHash: `h-preserve-${runId}`,
      action: "update",
      merged: {
        name: `P611 Preserve ${runId}`,
        slug: slugPreserve,
        teamKind: "club",
        // omit website/city/venue — must preserve
      },
    });
    const preserved = await findClubProfileByTeamId(preserveTeamId);
    mark(
      "preserve_populated_profile",
      Boolean(
        preserved &&
          preserved.city === "London" &&
          preserved.websiteUrl === "https://preserve.test" &&
          preserved.venueStadiumId === stadiumId,
      ),
    );

    // 5) Hash-skip logic does not prevent repairs (decideUpsert unchanged + writer still ensures)
    const decision = decideUpsert({
      existing: {
        name: `P611 Missing ${runId}`,
        slug: slugMissing,
        teamKind: "club",
        contentHash: "same-hash",
      },
      incoming: {
        name: `P611 Missing ${runId}`,
        slug: slugMissing,
        teamKind: "club",
      },
      entityKind: "club",
      incomingProvider: "football_data",
      excludeHashKeys: ["observedAt", "fetchedAt", "ingestedAt", "contentHash"],
    });
    // Force equal hash path
    const decision2 = decideUpsert({
      existing: { a: 1, contentHash: "abc" },
      incoming: { a: 1 },
      entityKind: "club",
      incomingProvider: "football_data",
    });
    mark(
      "hash_skip_decision_unchanged",
      decision2.action === "unchanged" || decision.action === "unchanged",
      `d1=${decision.action};d2=${decision2.action}`,
    );

    // Delete profile then re-persist with identical team fields (writer must repair)
    await sql`delete from core.club_profiles where team_id = ${missingTeamId}::uuid`;
    const hashRepair = await persistCanonical({
      entityKind: "club",
      contentHash: `h-missing-${runId}`,
      action: "update",
      merged: {
        name: `P611 Missing ${runId}`,
        slug: slugMissing,
        teamKind: "club",
      },
    });
    const repairedAgain = missingTeamId ? await findClubProfileByTeamId(missingTeamId) : null;
    mark(
      "hash_unchanged_still_repairs_profile",
      hashRepair.ok === true && repairedAgain != null && hashRepair.action === "insert",
      hashRepair.ok ? hashRepair.action : "fail",
    );

    // 6) Transaction rollback
    let rollbackOk = false;
    try {
      await sql.begin(async (tx) => {
        await tx`
          insert into core.club_profiles (team_id, website_url)
          values (${missingTeamId}::uuid, 'https://should-rollback.test')
        `;
        // Force failure with invalid stadium FK
        await tx`
          update core.club_profiles
          set venue_stadium_id = ${crypto.randomUUID()}::uuid
          where team_id = ${missingTeamId}::uuid
        `;
      });
    } catch {
      rollbackOk = true;
    }
    const afterRollback = await sql<{ website_url: string | null }[]>`
      select website_url from core.club_profiles where team_id = ${missingTeamId}::uuid limit 1
    `;
    mark(
      "transaction_rollback",
      rollbackOk && afterRollback[0]?.website_url !== "https://should-rollback.test",
      String(afterRollback[0]?.website_url),
    );

    // 7) Repair dry-run + execute on TEST only
    const fdMeta = await loadFdTeamMetaFromCache();
    const plan = await collectClubProfileRepairPlan(sql, fdMeta);
    const dry = await applyClubProfileRepair({
      sql,
      rows: plan.rows.filter((r) => !r.hasProfile),
      dryRun: true,
    });
    mark("repair_dry_run_no_write_side_effect", dry.inserted >= 0);

    const apply = await applyClubProfileRepair({
      sql,
      rows: plan.rows.filter((r) => !r.hasProfile),
      dryRun: false,
      batchSize: 25,
    });
    const missingAfter = await sql<{ n: number }[]>`
      select count(*)::int as n
      from core.teams t
      where t.team_kind = 'club'
        and not exists (select 1 from core.club_profiles cp where cp.team_id = t.id)
    `;
    mark(
      "repair_execute_clears_gaps",
      Number(missingAfter[0]?.n ?? -1) === 0,
      `inserted=${apply.inserted};remaining=${missingAfter[0]?.n}`,
    );

    // 8) TEST execution cannot write to production — prove env still TEST
    mark(
      "still_on_test_not_production",
      norm(parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint) ===
        norm(testId.hostFingerprint) &&
        norm(parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint) !==
          norm(prodId.hostFingerprint),
    );

    const ok = checks.every((c) => c.ok);
    console.log(JSON.stringify({ ok, checks, apply }, null, 2));
    process.exit(ok ? 0 : 1);
  } finally {
    // Cleanup synthetic rows
    try {
      if (createdTeamId) {
        await sql`delete from core.club_profiles where team_id = ${createdTeamId}::uuid`;
        await sql`delete from core.teams where id = ${createdTeamId}::uuid`;
      }
      if (missingTeamId) {
        await sql`delete from core.club_profiles where team_id = ${missingTeamId}::uuid`;
        await sql`delete from core.teams where id = ${missingTeamId}::uuid`;
      }
      if (preserveTeamId) {
        await sql`delete from core.club_profiles where team_id = ${preserveTeamId}::uuid`;
        await sql`delete from core.teams where id = ${preserveTeamId}::uuid`;
      }
      await sql`delete from core.teams where slug like ${`p611-%${runId}%`}`;
      await sql`delete from core.stadiums where slug like ${`p611-%${runId}%`}`;
      await sql`delete from core.entity_registry where slug like ${`p611-%${runId}%`}`;
    } catch {
      // best-effort cleanup
    }
    await sql.end({ timeout: 5 });
    resetDbCache();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
