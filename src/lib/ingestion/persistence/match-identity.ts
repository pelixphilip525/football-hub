/**
 * Match identity concurrency helpers.
 *
 * Guarantees:
 * - Provider external_entity_ids mapping remains authoritative when present.
 * - Soft fixture match uses competitionSeason + home + away + kickoff window (app-side).
 * - No UNIQUE(home, away, season) — repeated legitimate fixtures must remain distinct.
 * - Unknown kickoff (`null`) uses lock key suffix `unknown` and must NOT auto-merge
 *   with timed fixtures; resolution should return ambiguous/insufficient without kickoff.
 * - When postgres.js `sql` is provided, `pg_advisory_xact_lock` serializes create paths
 *   for the same identity bucket inside a transaction.
 */

export type MatchIdentityParts = {
  competitionSeasonId: string;
  homeTeamId: string;
  awayTeamId: string;
  kickoffAt?: string | null;
};

/** Hour-bucket kickoff when known; `unknown` when missing (unsafe to merge on lock alone). */
export function buildMatchIdentityLockKey(parts: MatchIdentityParts): string {
  const kickoff = parts.kickoffAt ? new Date(parts.kickoffAt) : null;
  const bucket =
    kickoff && !Number.isNaN(kickoff.getTime())
      ? kickoff.toISOString().slice(0, 13)
      : "unknown";
  return [
    "match-id",
    parts.competitionSeasonId,
    parts.homeTeamId,
    parts.awayTeamId,
    bucket,
  ].join(":");
}

export async function withMatchIdentityLock<T>(
  sql: import("postgres").Sql,
  key: string,
  fn: (tx: import("postgres").Sql) => Promise<T>,
): Promise<T> {
  return sql.begin(async (tx) => {
    const client = tx as unknown as import("postgres").Sql;
    await client`select pg_advisory_xact_lock(hashtext(${key}))`;
    return fn(client);
  });
}
