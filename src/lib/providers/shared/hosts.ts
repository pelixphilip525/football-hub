/** Shared allowlist helpers for provider adapters. */

export const API_FOOTBALL_HOSTS = [
  "v3.football.api-sports.io",
  "api-football-v1.p.rapidapi.com",
] as const;

export const FOOTBALL_DATA_HOSTS = ["api.football-data.org"] as const;

export const WIKIDATA_HOSTS = ["query.wikidata.org", "www.wikidata.org"] as const;

export const WIKIMEDIA_HOSTS = [
  "commons.wikimedia.org",
  "upload.wikimedia.org",
  "thumb.wikimedia.org",
] as const;

export const GITHUB_RAW_HOSTS = [
  "raw.githubusercontent.com",
  "github.com",
] as const;
