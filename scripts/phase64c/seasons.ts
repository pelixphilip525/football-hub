/** Season identity helpers. Do not invent dates outside observed fixture spans. */

export function mapBrazilCalendarSeason(providerSeason: number) {
  if (providerSeason < 2021 || providerSeason > 2025) return null;
  return {
    label: String(providerSeason),
    startYear: providerSeason,
    endYear: providerSeason,
    folder: String(providerSeason),
  };
}

export function mapSaudiFromFixtureSpan(input: {
  providerSeason: number;
  kickoffIsos: string[];
}) {
  const years = input.kickoffIsos
    .map((iso) => new Date(iso).getUTCFullYear())
    .filter((y) => Number.isFinite(y));
  if (!years.length) {
    return { verified: false as const, reason: "no_kickoffs" };
  }
  const min = Math.min(...years);
  const max = Math.max(...years);
  if (min === input.providerSeason && max === input.providerSeason + 1) {
    return {
      verified: true as const,
      label: `${min}/${String(max).slice(-2)}`,
      startYear: min,
      endYear: max,
      folder: `${min}-${String(max).slice(-2)}`,
      semantics: "cross_calendar",
    };
  }
  if (min === input.providerSeason && max === input.providerSeason) {
    return {
      verified: true as const,
      label: String(min),
      startYear: min,
      endYear: min,
      folder: String(min),
      semantics: "calendar_year",
    };
  }
  return {
    verified: false as const,
    reason: "span_does_not_match_provider_season",
    min,
    max,
    providerSeason: input.providerSeason,
  };
}
