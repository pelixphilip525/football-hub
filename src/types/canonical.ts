/**
 * Canonical identity types — provider-independent Football Hub IDs.
 * External provider IDs map through entity_provider_ids (see docs/DATABASE.md).
 */

export type CanonicalId = string & { readonly __brand: "CanonicalId" };

export type EntityKind =
  | "country"
  | "region"
  | "competition"
  | "competition_season"
  | "club"
  | "national_team"
  | "player"
  | "coach"
  | "stadium"
  | "match"
  | "transfer"
  | "news_article";

export type ProviderCode =
  | "api_football"
  | "football_data"
  | "wikidata"
  | "wikimedia_commons"
  | "openfootball"
  | "statsbomb"
  | "rss"
  | "manual";

export interface ProviderRef {
  provider: ProviderCode;
  externalId: string;
}
