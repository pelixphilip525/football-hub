/**
 * Isolated TEST rehearsal for national-team identity and provenance idempotency.
 * Synthetic rows are removed. Production is only read.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { identityEvidenceHash, insertIdentityProvenance } from "../src/lib/ingestion/identity-provenance";
import { bulkPersistMatches } from "../src/lib/ingestion/persistence/bulk-match-persist";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { assertAllPhase64d2aApprovals } from "./phase64d2a/approvals";
import { MAX_TEST_SQL_BYTES } from "./phase64d2a/scope";

async function digest(sql: import("postgres").Sql) {
  const rows = await sql`
    select
      (select count(*)::int from matches.matches) as matches,
      (select count(*)::int from core.teams where team_kind = 'club') as clubs,
      (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from matches.matches) as match_digest,
      (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.teams where team_kind = 'club') as club_digest
  `;
  return rows[0]!;
}

async function main() {
  assertAllPhase64d2aApprovals();
  const { primary, test } = openPrimaryAndTestTargets();
  const prefix = `p64d2a${Date.now().toString(36)}`;
  const before = await digest(primary.sql);
  const testBefore = Number((await test.sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
  const matchIds: string[] = [];
  try {
    await test.sql.begin(async (tx) => {
      await tx`
        insert into core.entity_registry (entity_kind, canonical_key, display_name)
        values ('national_team', ${`national_team:${prefix}-rollback`}, 'Rollback National')
      `;
      throw new Error("ROLLBACK_REHEARSAL");
    }).catch((error: unknown) => {
      if (!(error instanceof Error) || error.message !== "ROLLBACK_REHEARSAL") throw error;
    });
    const rolled = await test.sql`select count(*)::int as n from core.entity_registry where canonical_key = ${`national_team:${prefix}-rollback`}`;
    if (Number(rolled[0]?.n) !== 0) throw new Error("rollback left a national team");

    const created = await test.sql.begin(async (tx) => {
      const ids: string[] = [];
      for (const team of [
        ["ENG", "England"],
        ["SCO", "Scotland"],
        ["WAL", "Wales"],
        ["NIR", "Northern Ireland"],
      ]) {
        const entity = await tx`
          insert into core.entity_registry (entity_kind, canonical_key, slug, display_name)
          values ('national_team', ${`national_team:${prefix}-${team[0]!.toLowerCase()}`}, ${`${prefix}-${team[0]!.toLowerCase()}`}, ${team[1]!})
          returning id::text
        `;
        const row = await tx`
          insert into core.teams (entity_id, team_kind, slug, name, status)
          values (${String(entity[0]!.id)}::uuid, 'national', ${`${prefix}-${team[0]!.toLowerCase()}`}, ${team[1]!}, 'active')
          returning id::text, entity_id::text
        `;
        await tx`
          insert into core.national_team_profiles (team_id, fifa_code, association_name)
          values (${String(row[0]!.id)}::uuid, ${team[0]!}, ${team[1]!})
        `;
        ids.push(String(row[0]!.id), String(row[0]!.entity_id));
      }
      return ids;
    });
    const england = created[0]!;
    const englandEntity = created[1]!;
    const scotland = created[2]!;
    if (england === scotland) throw new Error("England and Scotland collapsed");
    const codes = await test.sql`
      select fifa_code from core.national_team_profiles
      where team_id = any(${[england, scotland, created[4], created[6]]}::uuid[])
      order by fifa_code
    `;
    if (codes.map((row) => String(row.fifa_code)).join() !== "ENG,NIR,SCO,WAL") {
      throw new Error("home nation codes were not stored separately");
    }

    const evidence = { association: "England", fifa: "ENG", phase: "6.4d.2a" };
    const first = await test.sql.begin((tx) => insertIdentityProvenance(tx, {
      canonicalEntityId: englandEntity, recordKind: "national_team_identity", recordId: `${prefix}-eng`,
      providerCode: "manual", evidence,
    }));
    const replay = await test.sql.begin((tx) => insertIdentityProvenance(tx, {
      canonicalEntityId: englandEntity, recordKind: "national_team_identity", recordId: `${prefix}-eng`,
      providerCode: "manual", evidence,
    }));
    const changed = await test.sql.begin((tx) => insertIdentityProvenance(tx, {
      canonicalEntityId: englandEntity, recordKind: "national_team_identity", recordId: `${prefix}-eng`,
      providerCode: "manual", evidence: { ...evidence, note: "changed" },
    }));
    const otherProvider = await test.sql.begin((tx) => insertIdentityProvenance(tx, {
      canonicalEntityId: englandEntity, recordKind: "national_team_identity", recordId: `${prefix}-eng`,
      providerCode: "openfootball", evidence,
    }));
    if (first !== "inserted" || replay !== "skipped_identical" || changed !== "inserted" || otherProvider !== "inserted") {
      throw new Error("provenance replay decision was wrong");
    }
    const concurrentEvidence = { ...evidence, case: "concurrent" };
    const pair = await Promise.all([
      test.sql.begin((tx) => insertIdentityProvenance(tx, {
        canonicalEntityId: englandEntity, recordKind: "national_team_identity", recordId: `${prefix}-concurrent`,
        providerCode: "manual", evidence: concurrentEvidence,
      })),
      test.sql.begin((tx) => insertIdentityProvenance(tx, {
        canonicalEntityId: englandEntity, recordKind: "national_team_identity", recordId: `${prefix}-concurrent`,
        providerCode: "manual", evidence: concurrentEvidence,
      })),
    ]);
    if (pair.filter((result) => result === "inserted").length !== 1) {
      throw new Error("concurrent identical provenance was not idempotent");
    }
    const hash = identityEvidenceHash(evidence);
    const beforeFail = await test.sql`
      select count(*)::int as n from ingestion.source_provenance
      where content_hash = ${hash} and provider_code = 'manual' and record_id = ${`${prefix}-eng`}
    `;
    await test.sql`select ${"not-an-int"}::int`.catch(() => undefined);
    const afterFail = await test.sql.begin((tx) => insertIdentityProvenance(tx, {
      canonicalEntityId: englandEntity, recordKind: "national_team_identity", recordId: `${prefix}-eng`,
      providerCode: "manual", evidence,
    }));
    if (afterFail !== "skipped_identical" || Number(beforeFail[0]?.n) !== 1) {
      throw new Error("annotation-style failure changed committed provenance");
    }

    const country = await test.sql`select id::text from core.countries limit 1`;
    const season = await test.sql`
      insert into core.seasons (label, start_year, end_year)
      values (${`${prefix}-s`}, 2090, 2091) returning id::text
    `;
    const compEntity = await test.sql`
      insert into core.entity_registry (entity_kind, canonical_key, display_name)
      values ('competition', ${`competition:${prefix}`}, ${`${prefix} tournament`}) returning id::text
    `;
    const comp = await test.sql`
      insert into core.competitions (entity_id, slug, name, competition_type, country_id)
      values (${String(compEntity[0]!.id)}::uuid, ${`${prefix}-tournament`}, ${`${prefix} tournament`}, 'international', null)
      returning id::text
    `;
    const cs = await test.sql`
      insert into core.competition_seasons (competition_id, season_id, name, is_current)
      values (${String(comp[0]!.id)}::uuid, ${String(season[0]!.id)}::uuid, 'UEFA Euro 2020', false)
      returning id::text
    `;
    const persisted = await bulkPersistMatches({
      sql: test.sql,
      chunkSize: 2,
      phaseLabel: "6.4d2a-rehearse",
      rows: [{
        competitionSeasonId: String(cs[0]!.id),
        homeTeamId: england,
        awayTeamId: scotland,
        status: "finished",
        kickoffAt: "2021-07-11T19:00:00.000Z",
        kickoffPrecision: "exact",
        roundName: "Final",
        isNeutralVenue: true,
        homeScoreFt: 1,
        awayScoreFt: 1,
        homeScoreEt: 2,
        awayScoreEt: 1,
        homeScorePen: null,
        awayScorePen: null,
        providerCode: "manual",
        externalId: `${prefix}-final`,
      }],
    });
    if (persisted.inserted !== 1 || !persisted.matchIds[0]) throw new Error("tournament fixture was not stored on TEST");
    matchIds.push(persisted.matchIds[0]);
    const replayMatch = await bulkPersistMatches({
      sql: test.sql,
      rows: [{
        competitionSeasonId: String(cs[0]!.id),
        homeTeamId: england,
        awayTeamId: scotland,
        status: "finished",
        kickoffAt: "2021-07-11T19:00:00.000Z",
        kickoffPrecision: "exact",
        roundName: "Final",
        isNeutralVenue: true,
        homeScoreFt: 1,
        awayScoreFt: 1,
        homeScoreEt: 2,
        awayScoreEt: 1,
        providerCode: "manual",
        externalId: `${prefix}-final`,
      }],
    });
    if (replayMatch.inserted !== 0 || replayMatch.unchanged !== 1) throw new Error("fixture replay was not unchanged");
    const score = await test.sql`
      select home_score_ft, home_score_et, away_score_pen, winner_team_id
      from matches.match_scores where match_id = ${persisted.matchIds[0]}::uuid
    `;
    if (Number(score[0]?.home_score_ft) !== 1 || Number(score[0]?.home_score_et) !== 2 || score[0]?.winner_team_id != null) {
      throw new Error("TEST score semantics drifted");
    }
    void country;
  } finally {
    if (matchIds.length) {
      const entities = await test.sql`select id::text from core.entity_registry where metadata->>'matchId' = any(${matchIds}::text[])`;
      const entityIds = entities.map((row) => String(row.id));
      if (entityIds.length) {
        await test.sql`delete from ingestion.source_provenance where canonical_entity_id = any(${entityIds}::uuid[])`;
        await test.sql`delete from ingestion.external_entity_ids where canonical_entity_id = any(${entityIds}::uuid[])`;
      }
      await test.sql`delete from matches.match_status_history where match_id = any(${matchIds}::uuid[])`;
      await test.sql`delete from matches.match_scores where match_id = any(${matchIds}::uuid[])`;
      await test.sql`delete from matches.matches where id = any(${matchIds}::uuid[])`;
      if (entityIds.length) await test.sql`delete from core.entity_registry where id = any(${entityIds}::uuid[])`;
    }
    const teams = await test.sql`select id::text, entity_id::text from core.teams where slug like ${`${prefix}%`}`;
    const teamIds = teams.map((row) => String(row.id));
    const teamEntities = teams.map((row) => String(row.entity_id));
    if (teamIds.length) {
      await test.sql`delete from core.national_team_profiles where team_id = any(${teamIds}::uuid[])`;
      await test.sql`delete from core.teams where id = any(${teamIds}::uuid[])`;
    }
    if (teamEntities.length) {
      await test.sql`delete from ingestion.source_provenance where canonical_entity_id = any(${teamEntities}::uuid[])`;
      await test.sql`delete from core.entity_registry where id = any(${teamEntities}::uuid[])`;
    }
    await test.sql`delete from core.competition_seasons where name = 'UEFA Euro 2020' and competition_id in (select id from core.competitions where slug like ${`${prefix}%`})`;
    const comps = await test.sql`select entity_id::text from core.competitions where slug like ${`${prefix}%`}`;
    await test.sql`delete from core.competitions where slug like ${`${prefix}%`}`;
    await test.sql`delete from core.seasons where label like ${`${prefix}%`}`;
    const compEntities = comps.map((row) => String(row.entity_id));
    if (compEntities.length) await test.sql`delete from core.entity_registry where id = any(${compEntities}::uuid[])`;
    await primary.end();
    await test.end();
  }
  const { primary: primaryAgain, test: testAgain } = openPrimaryAndTestTargets();
  try {
    const after = await digest(primaryAgain.sql);
    if (after.matches !== before.matches || after.clubs !== before.clubs || after.match_digest !== before.match_digest || after.club_digest !== before.club_digest) {
      throw new Error("primary changed during TEST rehearsal");
    }
    const testAfter = Number((await testAgain.sql`select pg_database_size(current_database())::bigint as b`)[0]?.b ?? 0);
    const growth = testAfter - testBefore;
    if (growth > MAX_TEST_SQL_BYTES) throw new Error("TEST SQL growth exceeded 5 MiB");
    console.log(JSON.stringify({ ok: true, testGrowthBytes: growth, primaryMatches: after.matches }, null, 2));
  } finally {
    await primaryAgain.end();
    await testAgain.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
