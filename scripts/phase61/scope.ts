/** Approved Phase 6.1 geographic and competition scope. */

export const APPROVED_COUNTRIES = [
  { iso2: "GB", iso3: "GBR", name: "United Kingdom" },
  { iso2: "ES", iso3: "ESP", name: "Spain" },
  { iso2: "IT", iso3: "ITA", name: "Italy" },
  { iso2: "DE", iso3: "DEU", name: "Germany" },
  { iso2: "FR", iso3: "FRA", name: "France" },
  { iso2: "BR", iso3: "BRA", name: "Brazil" },
  { iso2: "SA", iso3: "SAU", name: "Saudi Arabia" },
  { iso2: "PT", iso3: "PRT", name: "Portugal" },
  { iso2: "NL", iso3: "NLD", name: "Netherlands" },
  { iso2: "TR", iso3: "TUR", name: "Türkiye" },
  { iso2: "BE", iso3: "BEL", name: "Belgium" },
  { iso2: "AT", iso3: "AUT", name: "Austria" },asdf
] as const;

/** Football associations — regions under GB; do not invent ISO codes. */
export const APPROVED_ASSOCIATIONS = [
  { code: "ENG", name: "England", countryIso2: "GB" },
  { code: "SCO", name: "Scotland", countryIso2: "GB" },
] as const;

export const FD_PRIMARY_LEAGUES = [
  { code: "PL", name: "Premier League", countryIso2: "GB", associationCode: "ENG" },
  { code: "PD", name: "La Liga", countryIso2: "ES" },
  { code: "SA", name: "Serie A", countryIso2: "IT" },
  { code: "BL1", name: "Bundesliga", countryIso2: "DE" },
  { code: "FL1", name: "Ligue 1", countryIso2: "FR" },
  { code: "BSA", name: "Campeonato Brasileiro Série A", countryIso2: "BR" },
] as const;

export const AF_SAUDI = {
  leagueId: 307,
  name: "Saudi Pro League",
  countryIso2: "SA",
} as const;

export const OPENFOOTBALL_PL = {
  path: "/openfootball/football.json/master/2024-25/en.1.json",
  dataset: "openfootball/football.json/master/2024-25/en.1.json",
  competition: "Premier League",
  seasonLabel: "2024/25",
  seasonFolder: "2024-25",
  license: "CC0-1.0",
} as const;

export const PHASE61_MAX_EXTERNAL_REQUESTS = 25;
export const PHASE61_MAX_PRODUCTION_RECORDS = 1280;
export const PHASE61_MAX_TEST_RECORDS = 80;
export const OWNER_EXPECTED_TOKEN = "OWNER_IMPORT_OK";
export const BACKUP_OBJECT_KEY = "postgres/2026-12-01/phase53-primary.dump";
export const BACKUP_SHA256 =
  "9b2d90863100c359d3870b53c84d83d39cd910189772375f52b1f36f1b856fa0";
