import { normalizeClubName } from "../phase62/import-helpers";

export type ClubIndex = {
  byExt: Map<string, string>;
  byCountry: Map<string, string[]>;
};

export function resolveHistoricalClub(
  idx: ClubIndex,
  name: string,
  countryId: string,
  providerId: string | null,
  provider: string,
): { id: string } | { reason: string } {
  if (providerId) {
    const raw = providerId.split(":")[1] ?? providerId;
    const code = provider === "football_data" ? "football_data" : "api_football";
    const hit =
      idx.byExt.get(`${code}:${providerId}`) ??
      idx.byExt.get(`${code}:${raw}`) ??
      idx.byExt.get(`api-football:${raw}`);
    if (hit) return { id: hit };
  }
  const list = idx.byCountry.get(`${countryId}:${normalizeClubName(name)}`) ?? [];
  if (list.length === 1) return { id: list[0]! };
  if (list.length > 1) return { reason: "ambiguous_country_name" };
  return { reason: "missing" };
}

export function selectActiveCompetition<T extends { slug: string; iso2: string; isArchived: boolean }>(
  rows: T[],
  slug: string,
  iso2: string,
): T | null {
  const hits = rows.filter((r) => r.slug === slug && r.iso2 === iso2 && !r.isArchived);
  return hits.length === 1 ? hits[0]! : null;
}

export function verifiedFullTime(input: {
  status: string;
  home: number | null;
  away: number | null;
}) {
  if (input.status !== "finished" && input.status !== "awarded") {
    return { home: null, away: null };
  }
  if (
    input.home == null ||
    input.away == null ||
    !Number.isFinite(input.home) ||
    !Number.isFinite(input.away)
  ) {
    return { home: null, away: null };
  }
  return { home: input.home, away: input.away };
}

export function shouldSkipCompletedCheckpoint(status: string | null | undefined) {
  return status === "completed";
}
