/**
 * Bounded production integrity corrections for Phase 6.3C.2.
 */
import type postgres from "postgres";
import {
  AUSTRIAN_BUNDESLIGA,
  FD_QUOTA_CORRECTION,
  GERMAN_BUNDESLIGA,
  SAUDI_AF307,
  STADIUM_AF1374,
} from "./scope";

export async function rehearseBundesligaCorrection(sql: postgres.Sql): Promise<{
  ok: boolean;
  rolledBack: boolean;
  found: boolean;
  before?: Record<string, unknown>;
  afterInTx?: Record<string, unknown>;
  message?: string;
}> {
  const rows = await sql`
    select c.id::text, c.entity_id::text, c.country_id::text, co.iso2,
           er.canonical_key
    from core.competitions c
    join core.countries co on co.id = c.country_id
    join core.entity_registry er on er.id = c.entity_id
    where c.slug = ${GERMAN_BUNDESLIGA.slug}
    limit 1
  `;
  if (!rows[0]) {
    return {
      ok: true,
      rolledBack: true,
      found: false,
      message: "TEST has no bundesliga slug — skipped synthetic fixture",
    };
  }
  const de = await sql`
    select id::text from core.countries where iso2 = 'DE' limit 1
  `;
  if (!de[0]) {
    return {
      ok: true,
      rolledBack: true,
      found: true,
      before: rows[0],
      message: "TEST has no DE country — rollback rehearsal skipped",
    };
  }
  const before = rows[0];
  try {
    await sql.begin(async (tx) => {
      await tx`
        update core.competitions
        set country_id = ${String(de[0]!.id)}::uuid,
            updated_at = now()
        where id = ${String(before.id)}::uuid
      `;
      // Only flip registry key if present and not already country-qualified DE
      const key = String(before.canonical_key);
      if (key === GERMAN_BUNDESLIGA.oldCanonicalKey || !key.includes(":de:")) {
        await tx`
          update core.entity_registry
          set canonical_key = ${GERMAN_BUNDESLIGA.newCanonicalKey},
              updated_at = now()
          where id = ${String(before.entity_id)}::uuid
            and canonical_key = ${key}
        `;
      }
      const after = await tx`
        select c.country_id::text, co.iso2, er.canonical_key
        from core.competitions c
        join core.countries co on co.id = c.country_id
        join core.entity_registry er on er.id = c.entity_id
        where c.id = ${String(before.id)}::uuid
      `;
      if (String(after[0]?.iso2) !== "DE") {
        throw new Error("rehearsal_country_not_de");
      }
      throw new Error("PHASE63C2_REHEARSAL_ROLLBACK");
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes("PHASE63C2_REHEARSAL_ROLLBACK")) {
      return { ok: true, rolledBack: true, found: true, before };
    }
    return { ok: false, rolledBack: false, found: true, before, message: msg };
  }
  return { ok: false, rolledBack: false, found: true, before, message: "unexpected" };
}

export async function applyBundesligaCorrection(sql: postgres.Sql): Promise<{
  ok: boolean;
  german: Record<string, unknown>;
  austrian: Record<string, unknown> | null;
  austrianKeyUpdated: boolean;
  austrianKeyRequiresSeparateApproval: boolean;
  participants: number;
  mappings: unknown[];
  seasons: unknown[];
}> {
  const germanBefore = await sql`
    select c.id::text, c.entity_id::text, c.slug, c.name, c.country_id::text,
           co.iso2, er.canonical_key, er.id::text as registry_id
    from core.competitions c
    join core.countries co on co.id = c.country_id
    join core.entity_registry er on er.id = c.entity_id
    where c.id = ${GERMAN_BUNDESLIGA.competitionId}::uuid
    limit 1
  `;
  if (!germanBefore[0]) {
    throw new Error("German Bundesliga UUID not found on primary");
  }
  const g = germanBefore[0];
  if (String(g.id) !== GERMAN_BUNDESLIGA.competitionId) {
    throw new Error("German Bundesliga UUID mismatch");
  }
  if (String(g.entity_id) !== GERMAN_BUNDESLIGA.entityId) {
    throw new Error("German Bundesliga entity UUID mismatch");
  }

  const austrianBefore = await sql`
    select c.id::text, c.entity_id::text, c.slug, c.country_id::text,
           co.iso2, er.canonical_key
    from core.competitions c
    join core.countries co on co.id = c.country_id
    join core.entity_registry er on er.id = c.entity_id
    where c.id = ${AUSTRIAN_BUNDESLIGA.competitionId}::uuid
    limit 1
  `;

  let austrianKeyUpdated = false;
  const austrianKeyRequiresSeparateApproval = false;

  await sql.begin(async (tx) => {
    // Country fix only when currently Austria (collision state)
    if (String(g.country_id) === GERMAN_BUNDESLIGA.atCountryId) {
      await tx`
        update core.competitions
        set country_id = ${GERMAN_BUNDESLIGA.deCountryId}::uuid,
            updated_at = now()
        where id = ${GERMAN_BUNDESLIGA.competitionId}::uuid
          and country_id = ${GERMAN_BUNDESLIGA.atCountryId}::uuid
      `;
    } else if (String(g.country_id) !== GERMAN_BUNDESLIGA.deCountryId) {
      throw new Error(
        `Unexpected German Bundesliga country_id=${g.country_id}; abort`,
      );
    }

    if (String(g.canonical_key) === GERMAN_BUNDESLIGA.oldCanonicalKey) {
      await tx`
        update core.entity_registry
        set canonical_key = ${GERMAN_BUNDESLIGA.newCanonicalKey},
            updated_at = now()
        where id = ${GERMAN_BUNDESLIGA.entityId}::uuid
          and canonical_key = ${GERMAN_BUNDESLIGA.oldCanonicalKey}
      `;
    }

    // Related Austrian registry key — covered by same Bundesliga correction auth
    // when country association is AT and key is unqualified collision form.
    const a = austrianBefore[0];
    if (
      a &&
      String(a.iso2) === "AT" &&
      String(a.canonical_key) === AUSTRIAN_BUNDESLIGA.oldCanonicalKey
    ) {
      await tx`
        update core.entity_registry
        set canonical_key = ${AUSTRIAN_BUNDESLIGA.newCanonicalKey},
            updated_at = now()
        where id = ${AUSTRIAN_BUNDESLIGA.entityId}::uuid
          and canonical_key = ${AUSTRIAN_BUNDESLIGA.oldCanonicalKey}
      `;
      austrianKeyUpdated = true;
    }
  });

  const germanAfter = await sql`
    select c.id::text, c.entity_id::text, c.slug, c.country_id::text,
           co.iso2, er.canonical_key
    from core.competitions c
    join core.countries co on co.id = c.country_id
    join core.entity_registry er on er.id = c.entity_id
    where c.id = ${GERMAN_BUNDESLIGA.competitionId}::uuid
  `;
  const austrianAfter = await sql`
    select c.id::text, c.entity_id::text, c.slug, c.country_id::text,
           co.iso2, er.canonical_key
    from core.competitions c
    join core.countries co on co.id = c.country_id
    join core.entity_registry er on er.id = c.entity_id
    where c.id = ${AUSTRIAN_BUNDESLIGA.competitionId}::uuid
  `;
  const participants = await sql`
    select count(*)::int as n
    from core.competition_participants cp
    join core.competition_seasons cs on cs.id = cp.competition_season_id
    where cs.competition_id = ${GERMAN_BUNDESLIGA.competitionId}::uuid
  `;
  const mappings = await sql`
    select provider_code, external_id, entity_kind
    from ingestion.external_entity_ids
    where canonical_entity_id = ${GERMAN_BUNDESLIGA.entityId}::uuid
  `;
  const seasons = await sql`
    select cs.id::text, cs.name, cs.is_current, s.label as season_label
    from core.competition_seasons cs
    left join core.seasons s on s.id = cs.season_id
    where cs.competition_id = ${GERMAN_BUNDESLIGA.competitionId}::uuid
  `;

  if (String(germanAfter[0]?.iso2) !== "DE") {
    throw new Error("Post-commit German Bundesliga country is not DE");
  }
  if (String(germanAfter[0]?.id) !== GERMAN_BUNDESLIGA.competitionId) {
    throw new Error("German competition UUID changed unexpectedly");
  }

  return {
    ok: true,
    german: {
      before: g,
      after: germanAfter[0],
      newCanonicalKey: GERMAN_BUNDESLIGA.newCanonicalKey,
      note:
        "C.1 proposed competition:de:dfb:...; applied implemented identity key without guessed association",
    },
    austrian: austrianAfter[0]
      ? {
          before: austrianBefore[0],
          after: austrianAfter[0],
          newCanonicalKey: AUSTRIAN_BUNDESLIGA.newCanonicalKey,
          note:
            "C.1 proposed ...:oefb:...; applied implemented identity key without guessed association",
        }
      : null,
    austrianKeyUpdated,
    austrianKeyRequiresSeparateApproval,
    participants: Number(participants[0]?.n ?? 0),
    mappings,
    seasons,
  };
}

export async function reconcileSaudi307(sql: postgres.Sql): Promise<{
  ok: boolean;
  resolved: boolean;
  reason: string;
  evidence: Record<string, unknown>;
}> {
  const conflict = await sql`
    select id::text, status, left_value, right_value, entity_kind, field_name
    from ingestion.data_conflicts
    where id = ${SAUDI_AF307.conflictId}::uuid
    limit 1
  `;
  if (!conflict[0]) {
    return {
      ok: false,
      resolved: false,
      reason: "conflict_row_missing",
      evidence: {},
    };
  }
  if (String(conflict[0].status) !== "open") {
    return {
      ok: true,
      resolved: String(conflict[0].status) === "resolved",
      reason: `already_${conflict[0].status}`,
      evidence: { conflict: conflict[0] },
    };
  }

  const comps = await sql`
    select c.id::text, c.entity_id::text, c.slug, c.name, c.is_archived,
           co.iso2
    from core.competitions c
    left join core.countries co on co.id = c.country_id
    where c.id in (
      ${SAUDI_AF307.activeCompetitionId}::uuid,
      ${SAUDI_AF307.archivedCompetitionId}::uuid
    )
  `;
  const maps = await sql`
    select external_id, canonical_entity_id::text, entity_kind
    from ingestion.external_entity_ids
    where provider_code = 'api_football'
      and entity_kind = 'competition'
      and external_id = ${SAUDI_AF307.externalId}
  `;
  const seasons = await sql`
    select cs.id::text, s.label as season_label, cs.is_current,
           (select count(*)::int from core.competition_participants cp
              where cp.competition_season_id = cs.id) as participants
    from core.competition_seasons cs
    left join core.seasons s on s.id = cs.season_id
    where cs.competition_id = ${SAUDI_AF307.activeCompetitionId}::uuid
    order by s.label
  `;
  const archivedMaps = await sql`
    select count(*)::int as n
    from ingestion.external_entity_ids
    where canonical_entity_id = ${SAUDI_AF307.archivedEntityId}::uuid
  `;
  const archivedSeasons = await sql`
    select count(*)::int as n
    from core.competition_seasons
    where competition_id = ${SAUDI_AF307.archivedCompetitionId}::uuid
  `;

  const liveOnlyActive =
    maps.length === 1 &&
    String(maps[0]?.canonical_entity_id) === SAUDI_AF307.activeEntityId;
  const archivedClean =
    Number(archivedMaps[0]?.n ?? -1) === 0 &&
    Number(archivedSeasons[0]?.n ?? -1) === 0;
  const active = comps.find((c) => String(c.id) === SAUDI_AF307.activeCompetitionId);
  const archived = comps.find(
    (c) => String(c.id) === SAUDI_AF307.archivedCompetitionId,
  );
  const structureOk =
    active &&
    !active.is_archived &&
    String(active.slug) === "pro-league" &&
    archived &&
    archived.is_archived &&
    String(archived.slug) === "saudi-pro-league";

  const evidence = {
    competitions: comps,
    af307Mappings: maps,
    seasons,
    archivedMappingCount: Number(archivedMaps[0]?.n ?? 0),
    archivedSeasonCount: Number(archivedSeasons[0]?.n ?? 0),
    liveOnlyActive,
    archivedClean,
    structureOk,
  };

  if (!liveOnlyActive || !archivedClean || !structureOk) {
    return {
      ok: true,
      resolved: false,
      reason: "insufficient_evidence_leave_open",
      evidence,
    };
  }

  await sql`
    update ingestion.data_conflicts
    set status = 'resolved',
        resolution = ${"Evidence-backed: AF 307 maps solely to active pro-league; archived saudi-pro-league has zero mappings and zero seasons. Preserve archived row; no remap; no UUID merge. Phase 6.3C.2."},
        updated_at = now()
    where id = ${SAUDI_AF307.conflictId}::uuid
      and status = 'open'
  `;

  return {
    ok: true,
    resolved: true,
    reason: "archived_duplicate_explains_conflict",
    evidence,
  };
}

export async function preserveStadium1374(sql: postgres.Sql): Promise<{
  ok: boolean;
  status: string;
  note: string;
  conflict: unknown;
  orphan: unknown;
}> {
  const conflict = await sql`
    select id::text, status, left_value, right_value
    from ingestion.data_conflicts
    where id = ${STADIUM_AF1374.conflictId}::uuid
  `;
  const orphan = await sql`
    select id::text, entity_id::text, slug, name, city, capacity
    from core.stadiums
    where id = ${STADIUM_AF1374.orphanStadiumId}::uuid
  `;
  return {
    ok: true,
    status: String(conflict[0]?.status ?? "missing"),
    note: "No merge/delete/remap — insufficient equivalence evidence (owner prohibition)",
    conflict: conflict[0] ?? null,
    orphan: orphan[0] ?? null,
  };
}

export async function applyFdQuotaCorrection(sql: postgres.Sql): Promise<{
  ok: boolean;
  before: unknown;
  after: unknown;
  usagePreserved: unknown;
}> {
  const before = await sql`
    select id::text, provider_code, name, daily_limit, minute_limit, reset_timezone
    from system.api_quota_groups
    where provider_code = ${FD_QUOTA_CORRECTION.providerCode}
      and name = ${FD_QUOTA_CORRECTION.groupName}
    limit 1
  `;
  if (!before[0]) {
    throw new Error("football_data shared-default quota group missing");
  }
  if (Number(before[0].minute_limit) !== FD_QUOTA_CORRECTION.minuteLimit) {
    throw new Error(
      `Unexpected minute_limit=${before[0].minute_limit}; refusing to alter`,
    );
  }

  const usageBefore = await sql`
    select usage_date::text, reserved_count, confirmed_count
    from system.api_usage_daily
    where quota_group_id = ${String(before[0].id)}::uuid
    order by usage_date desc
    limit 5
  `;

  await sql`
    update system.api_quota_groups
    set daily_limit = ${FD_QUOTA_CORRECTION.newDailyLimit},
        updated_at = now()
    where id = ${String(before[0].id)}::uuid
      and provider_code = ${FD_QUOTA_CORRECTION.providerCode}
  `;

  const after = await sql`
    select id::text, provider_code, name, daily_limit, minute_limit, reset_timezone
    from system.api_quota_groups
    where id = ${String(before[0].id)}::uuid
  `;
  const usageAfter = await sql`
    select usage_date::text, reserved_count, confirmed_count
    from system.api_usage_daily
    where quota_group_id = ${String(before[0].id)}::uuid
    order by usage_date desc
    limit 5
  `;

  // Usage counters must be unchanged
  if (JSON.stringify(usageBefore) !== JSON.stringify(usageAfter)) {
    throw new Error("Quota usage counters changed unexpectedly — abort integrity");
  }

  return {
    ok: true,
    before: before[0],
    after: after[0],
    usagePreserved: usageAfter,
  };
}
