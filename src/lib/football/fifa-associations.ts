/**
 * Verified senior association identities for the authorized tournament editions.
 * Aliases cover the spellings in the cached OpenFootball files. ISO codes are not invented.
 */

export type Association = {
  name: string;
  fifaCode: string;
  slug: string;
  confederation: "UEFA" | "CONMEBOL" | "CONCACAF" | "CAF" | "AFC" | "OFC";
  featured: boolean;
  aliases: string[];
};

const ROWS: Association[] = [
  ["Albania", "ALB", "UEFA"],
  ["Algeria", "ALG", "CAF"],
  ["Argentina", "ARG", "CONMEBOL"],
  ["Australia", "AUS", "AFC"],
  ["Austria", "AUT", "UEFA"],
  ["Belgium", "BEL", "UEFA"],
  ["Bolivia", "BOL", "CONMEBOL"],
  ["Bosnia and Herzegovina", "BIH", "UEFA", ["bosnia herzegovina", "bosnia and herzegovina"]],
  ["Brazil", "BRA", "CONMEBOL"],
  ["Cameroon", "CMR", "CAF"],
  ["Canada", "CAN", "CONCACAF"],
  ["Chile", "CHI", "CONMEBOL"],
  ["Colombia", "COL", "CONMEBOL"],
  ["Costa Rica", "CRC", "CONCACAF"],
  ["Croatia", "CRO", "UEFA"],
  ["Czech Republic", "CZE", "UEFA", ["czech republic", "czechia"]],
  ["Côte d'Ivoire", "CIV", "CAF", ["cote d ivoire", "ivory coast"]],
  ["Denmark", "DEN", "UEFA"],
  ["Ecuador", "ECU", "CONMEBOL"],
  ["Egypt", "EGY", "CAF"],
  ["England", "ENG", "UEFA"],
  ["Finland", "FIN", "UEFA"],
  ["France", "FRA", "UEFA"],
  ["Georgia", "GEO", "UEFA"],
  ["Germany", "GER", "UEFA"],
  ["Ghana", "GHA", "CAF"],
  ["Greece", "GRE", "UEFA"],
  ["Honduras", "HON", "CONCACAF"],
  ["Hungary", "HUN", "UEFA"],
  ["Iceland", "ISL", "UEFA"],
  ["Iran", "IRN", "AFC"],
  ["Italy", "ITA", "UEFA"],
  ["Jamaica", "JAM", "CONCACAF"],
  ["Japan", "JPN", "AFC"],
  ["Mexico", "MEX", "CONCACAF"],
  ["Morocco", "MAR", "CAF"],
  ["Netherlands", "NED", "UEFA"],
  ["Nigeria", "NGA", "CAF"],
  ["North Macedonia", "MKD", "UEFA", ["north macedonia"]],
  ["Northern Ireland", "NIR", "UEFA"],
  ["Panama", "PAN", "CONCACAF"],
  ["Paraguay", "PAR", "CONMEBOL"],
  ["Peru", "PER", "CONMEBOL"],
  ["Poland", "POL", "UEFA"],
  ["Portugal", "POR", "UEFA"],
  ["Qatar", "QAT", "AFC"],
  ["Republic of Ireland", "IRL", "UEFA", ["ireland", "republic of ireland"]],
  ["Romania", "ROU", "UEFA"],
  ["Russia", "RUS", "UEFA"],
  ["Saudi Arabia", "KSA", "AFC"],
  ["Scotland", "SCO", "UEFA"],
  ["Senegal", "SEN", "CAF"],
  ["Serbia", "SRB", "UEFA"],
  ["Slovakia", "SVK", "UEFA"],
  ["Slovenia", "SVN", "UEFA"],
  ["South Korea", "KOR", "AFC", ["south korea", "korea republic"]],
  ["Spain", "ESP", "UEFA"],
  ["Sweden", "SWE", "UEFA"],
  ["Switzerland", "SUI", "UEFA"],
  ["Tunisia", "TUN", "CAF"],
  ["Turkey", "TUR", "UEFA", ["turkey", "turkiye"]],
  ["Ukraine", "UKR", "UEFA"],
  ["United States", "USA", "CONCACAF", ["usa", "united states"]],
  ["Uruguay", "URU", "CONMEBOL"],
  ["Venezuela", "VEN", "CONMEBOL"],
  ["Wales", "WAL", "UEFA"],
].map((row) => {
  const [name, fifaCode, confederation, aliases] = row as [string, string, Association["confederation"], string[]?];
  const featured = confederation === "UEFA" || fifaCode === "BRA" || fifaCode === "KSA";
  return {
    name,
    fifaCode,
    slug: `national-${fifaCode.toLowerCase()}`,
    confederation,
    featured,
    aliases: aliases ?? [normalizeAssociationName(name)],
  };
});

export function normalizeAssociationName(name: string) {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const BY_ALIAS = new Map<string, Association>();
for (const row of ROWS) {
  for (const alias of row.aliases) {
    const key = normalizeAssociationName(alias);
    const existing = BY_ALIAS.get(key);
    if (existing && existing.fifaCode !== row.fifaCode) {
      throw new Error(`association alias collision ${key}`);
    }
    BY_ALIAS.set(key, row);
  }
}

export function resolveAssociation(name: string): Association | null {
  return BY_ALIAS.get(normalizeAssociationName(name)) ?? null;
}

export const ASSOCIATIONS = ROWS;
