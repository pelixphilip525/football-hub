/**
 * Bounded multi-row player + nationality insert for high-throughput imports.
 * Uses one postgres.js transaction per batch. Does not auto-merge by name.
 */
import type postgres from "postgres";
import { slugify } from "./production-writers";

export type PlayerBatchRow = {
  fullName: string;
  displayName?: string;
  slug?: string;
  dateOfBirth?: string | null;
  placeOfBirth?: string | null;
  heightCm?: number | null;
  weightKg?: number | null;
  preferredFoot?: string | null;
  nationalityCountryId?: string | null;
  primaryPositionCode?: string | null;
  entityId?: string;
};

export type PlayerBatchResult = {
  insertedPlayers: number;
  unchanged: number;
  failed: number;
  playerIds: string[];
  elapsedMs: number;
  roundTripsEstimate: number;
};

export async function batchInsertPlayers(input: {
  sql: postgres.Sql;
  rows: PlayerBatchRow[];
}): Promise<PlayerBatchResult> {
  const t0 = performance.now();
  let insertedPlayers = 0;
  let unchanged = 0;
  let failed = 0;
  let roundTripsEstimate = 1; // begin
  const playerIds: string[] = [];

  try {
    await input.sql.begin(async (tx) => {
      for (const row of input.rows) {
        const displayName = row.displayName ?? row.fullName;
        const slug = row.slug ?? slugify(displayName);
        const dob = row.dateOfBirth ?? null;
        const canonicalKey = dob
          ? `player:${slug}:${dob}`
          : `player:${slug}:unknown-dob`;
        let entityId = row.entityId ?? null;

        // Savepoint so one row failure does not abort the whole batch TX.
        const sp = `sp_${playerIds.length}_${insertedPlayers}`;
        await tx.unsafe(`savepoint ${sp}`);
        roundTripsEstimate += 1;
        try {
          const existing = await tx<{ id: string; entity_id: string }[]>`
            select id, entity_id from core.players
            where slug = ${slug}
            limit 1
          `;
          roundTripsEstimate += 1;
          if (existing[0]) {
            unchanged += 1;
            playerIds.push(String(existing[0].id));
            await tx.unsafe(`release savepoint ${sp}`);
            continue;
          }

          if (!entityId) {
            const reg = await tx<{ id: string }[]>`
              insert into core.entity_registry (
                entity_kind, canonical_key, slug, display_name, status
              ) values (
                'player', ${canonicalKey}, ${slug}, ${displayName}, 'active'
              )
              on conflict (canonical_key) do update
                set display_name = excluded.display_name,
                    updated_at = now()
              returning id
            `;
            entityId = String(reg[0]!.id);
            roundTripsEstimate += 1;
          }

          const player = await tx<{ id: string }[]>`
            insert into core.players (
              entity_id, slug, full_name, display_name, date_of_birth,
              place_of_birth, height_cm, weight_kg, preferred_foot, status
            ) values (
              ${entityId}::uuid,
              ${slug},
              ${row.fullName},
              ${displayName},
              ${dob}::date,
              ${row.placeOfBirth ?? null},
              ${row.heightCm ?? null},
              ${row.weightKg ?? null},
              ${row.preferredFoot ?? null},
              'active'
            )
            returning id
          `;
          roundTripsEstimate += 1;
          const playerId = String(player[0]!.id);
          playerIds.push(playerId);
          insertedPlayers += 1;

          if (row.nationalityCountryId) {
            await tx`
              insert into core.player_nationalities (player_id, country_id, is_primary)
              values (${playerId}::uuid, ${row.nationalityCountryId}::uuid, true)
              on conflict do nothing
            `;
            roundTripsEstimate += 1;
          }
          if (row.primaryPositionCode) {
            await tx`
              insert into core.player_positions (player_id, position_code, is_primary)
              values (${playerId}::uuid, ${row.primaryPositionCode}, true)
              on conflict do nothing
            `;
            roundTripsEstimate += 1;
          }
          await tx.unsafe(`release savepoint ${sp}`);
        } catch {
          failed += 1;
          await tx.unsafe(`rollback to savepoint ${sp}`);
        }
      }
    });
  } catch {
    failed += input.rows.length - insertedPlayers - unchanged;
  }

  return {
    insertedPlayers,
    unchanged,
    failed,
    playerIds,
    elapsedMs: performance.now() - t0,
    roundTripsEstimate,
  };
}
