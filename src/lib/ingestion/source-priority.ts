import type { EntityKind, ProviderCode } from "@/types/canonical";

export type IngestionEntityKind =
  | EntityKind
  | "match_event"
  | "lineup"
  | "standing"
  | "standing_row"
  | "team_match_stats"
  | "player_match_stats"
  | "media"
  | "competition_stage"
  | "squad";

export type SourcePriorityTable = Partial<
  Record<IngestionEntityKind, Partial<Record<string, readonly ProviderCode[]>>>
>;

const IDENTITY_PRIORITY: readonly ProviderCode[] = [
  "wikidata",
  "api_football",
  "football_data",
  "statsbomb",
  "openfootball",
  "manual",
];

const LIVE_MATCH_PRIORITY: readonly ProviderCode[] = [
  "api_football",
  "football_data",
  "openfootball",
  "statsbomb",
  "manual",
];

export const DEFAULT_SOURCE_PRIORITY: SourcePriorityTable = {
  country: {
    "*": ["wikidata", "football_data", "api_football", "manual"],
    iso2: ["wikidata", "football_data", "manual"],
    name: ["wikidata", "football_data", "api_football", "manual"],
  },
  region: {
    "*": ["wikidata", "manual"],
  },
  competition: {
    "*": ["wikidata", "football_data", "api_football", "openfootball", "manual"],
    name: ["wikidata", "football_data", "openfootball", "api_football", "manual"],
  },
  competition_season: {
    "*": ["football_data", "api_football", "openfootball", "wikidata", "manual"],
    isCurrent: ["api_football", "football_data", "manual"],
  },
  competition_stage: {
    "*": ["football_data", "openfootball", "api_football", "manual"],
  },
  club: {
    "*": IDENTITY_PRIORITY,
    name: ["wikidata", "api_football", "football_data", "openfootball", "manual"],
  },
  national_team: {
    "*": ["wikidata", "football_data", "api_football", "manual"],
  },
  player: {
    "*": IDENTITY_PRIORITY,
    dateOfBirth: ["wikidata", "api_football", "statsbomb", "football_data", "manual"],
    fullName: ["wikidata", "api_football", "statsbomb", "football_data", "manual"],
  },
  coach: {
    "*": ["wikidata", "api_football", "football_data", "manual"],
  },
  stadium: {
    "*": ["wikidata", "api_football", "football_data", "manual"],
  },
  match: {
    "*": LIVE_MATCH_PRIORITY,
    kickoffAt: ["api_football", "football_data", "openfootball", "statsbomb", "manual"],
    status: ["api_football", "football_data", "openfootball", "manual"],
  },
  match_event: {
    "*": ["statsbomb", "api_football", "football_data", "manual"],
    payload: ["statsbomb", "api_football", "manual"],
  },
  lineup: {
    "*": ["statsbomb", "api_football", "football_data", "manual"],
  },
  team_match_stats: {
    "*": ["api_football", "statsbomb", "football_data", "manual"],
  },
  player_match_stats: {
    "*": ["api_football", "statsbomb", "football_data", "manual"],
  },
  standing: {
    "*": ["football_data", "api_football", "openfootball", "manual"],
  },
  standing_row: {
    "*": ["football_data", "api_football", "openfootball", "manual"],
    points: ["football_data", "api_football", "openfootball", "manual"],
  },
  transfer: {
    "*": ["api_football", "wikidata", "football_data", "manual"],
  },
  media: {
    "*": ["wikimedia_commons", "wikidata", "manual"],
    sourceUrl: ["wikimedia_commons", "manual"],
    license: ["wikimedia_commons", "wikidata", "manual"],
  },
  squad: {
    "*": ["api_football", "statsbomb", "football_data", "manual"],
  },
};

export function getFieldSourcePriority(
  entityKind: IngestionEntityKind,
  field: string,
  table: SourcePriorityTable = DEFAULT_SOURCE_PRIORITY,
): readonly ProviderCode[] {
  const entityTable = table[entityKind];
  if (!entityTable) return [];
  return entityTable[field] ?? entityTable["*"] ?? [];
}

export function compareProviderPriority(
  entityKind: IngestionEntityKind,
  field: string,
  a: ProviderCode,
  b: ProviderCode,
  table: SourcePriorityTable = DEFAULT_SOURCE_PRIORITY,
): number {
  const order = getFieldSourcePriority(entityKind, field, table);
  const ai = order.indexOf(a);
  const bi = order.indexOf(b);
  if (ai === -1 && bi === -1) return 0;
  if (ai === -1) return 1;
  if (bi === -1) return -1;
  return ai - bi;
}

export function pickPreferredProvider(
  entityKind: IngestionEntityKind,
  field: string,
  candidates: readonly ProviderCode[],
  table: SourcePriorityTable = DEFAULT_SOURCE_PRIORITY,
): ProviderCode | null {
  if (candidates.length === 0) return null;
  const order = getFieldSourcePriority(entityKind, field, table);
  for (const preferred of order) {
    if (candidates.includes(preferred)) return preferred;
  }
  return candidates[0] ?? null;
}