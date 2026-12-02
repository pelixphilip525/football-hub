/**
 * Country-qualified competition identity — never resolve by display name
 * or unqualified slug alone.
 *
 * Canonical registry key is stable identity.
 * Presentation slug may remain short for URLs when unique; collisions must
 * use a country/association-qualified presentation slug.
 */

function slugify(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

export type CompetitionIdentityInput = {
  name: string;
  competitionType: string;
  /** ISO 3166-1 alpha-2 when known */
  countryIso2?: string | null;
  /** Association / region code (e.g. ENG, SCO) when country alone is insufficient */
  associationCode?: string | null;
  gender?: string | null;
  /** Explicit presentation slug override (must still be unique in DB) */
  presentationSlug?: string | null;
  /** Optional provider short code for disambiguation hints */
  shortName?: string | null;
};

export type CompetitionIdentityParts = {
  /** Stable registry key — includes geography + type + gender + name slug */
  canonicalKey: string;
  /** Presentation slug for public URLs */
  presentationSlug: string;
  /** Name slug segment only (not unique across countries) */
  nameSlug: string;
  countryIso2: string | null;
  associationCode: string | null;
  competitionType: string;
  gender: string;
};

function normCode(value: string | null | undefined): string | null {
  if (!value) return null;
  const t = value.trim().toUpperCase();
  return t || null;
}

function normGender(value: string | null | undefined): string {
  const g = (value ?? "male").trim().toLowerCase();
  if (g === "female" || g === "women" || g === "w") return "female";
  if (g === "mixed") return "mixed";
  return "male";
}

function normType(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, "_");
}

/**
 * Build a country/association-qualified canonical key.
 * Example: competition:de:league:male:bundesliga
 *          competition:at:league:male:bundesliga
 *          competition:gb:eng:league:male:premier-league
 *          competition:gb:sco:league:male:premiership
 *          competition:sa:league:male:saudi-pro-league
 */
export function buildCompetitionIdentity(
  input: CompetitionIdentityInput,
): CompetitionIdentityParts {
  const nameSlug = slugify(input.name);
  const competitionType = normType(input.competitionType);
  const gender = normGender(input.gender);
  const countryIso2 = normCode(input.countryIso2)?.toLowerCase() ?? null;
  const associationCode = normCode(input.associationCode)?.toLowerCase() ?? null;

  const geoParts: string[] = [];
  if (countryIso2) geoParts.push(countryIso2);
  if (associationCode && associationCode !== countryIso2) {
    geoParts.push(associationCode);
  }
  if (geoParts.length === 0) {
    // Fail-soft for incomplete data: require type+gender+name but flag as unqualified
    geoParts.push("xx");
  }

  const canonicalKey = [
    "competition",
    ...geoParts,
    competitionType,
    gender,
    nameSlug,
  ].join(":");

  // Prefer explicit presentation slug; otherwise country-qualify when country known
  // so DE/AT Bundesliga never share a presentation slug by default.
  const presentationSlug =
    (input.presentationSlug?.trim() && slugify(input.presentationSlug)) ||
    (countryIso2 ? `${nameSlug}-${countryIso2}` : nameSlug);

  // Keep well-known short URLs when the caller supplies a unique presentationSlug
  // (e.g. existing German bundesliga). Callers must ensure uniqueness.

  return {
    canonicalKey,
    presentationSlug,
    nameSlug,
    countryIso2,
    associationCode,
    competitionType,
    gender,
  };
}

/** True when two competition identities collide on presentation slug but not geography. */
export function isCrossCountryPresentationCollision(
  a: CompetitionIdentityParts,
  b: CompetitionIdentityParts,
): boolean {
  return (
    a.nameSlug === b.nameSlug &&
    a.presentationSlug === b.presentationSlug &&
    a.canonicalKey !== b.canonicalKey
  );
}

/**
 * Prefer existing presentation slug when already bound to this canonical entity;
 * otherwise use the identity-derived presentation slug.
 */
export function choosePresentationSlug(input: {
  identity: CompetitionIdentityParts;
  existingSlugForCanonical?: string | null;
  /** When true, keep legacy short slug if provided and unique for this entity */
  preferExisting?: boolean;
}): string {
  if (input.preferExisting && input.existingSlugForCanonical) {
    return input.existingSlugForCanonical;
  }
  return input.identity.presentationSlug;
}

export const COMPETITION_IDENTITY_EXAMPLES = {
  germanBundesliga: buildCompetitionIdentity({
    name: "Bundesliga",
    competitionType: "league",
    countryIso2: "DE",
    gender: "male",
    presentationSlug: "bundesliga",
  }),
  austrianBundesliga: buildCompetitionIdentity({
    name: "Bundesliga",
    competitionType: "league",
    countryIso2: "AT",
    gender: "male",
  }),
  saudiProLeague: buildCompetitionIdentity({
    name: "Saudi Pro League",
    competitionType: "league",
    countryIso2: "SA",
    gender: "male",
    presentationSlug: "pro-league",
  }),
  scottishPremiership: buildCompetitionIdentity({
    name: "Premiership",
    competitionType: "league",
    countryIso2: "GB",
    associationCode: "SCO",
    gender: "male",
  }),
  faCup: buildCompetitionIdentity({
    name: "FA Cup",
    competitionType: "cup",
    countryIso2: "GB",
    associationCode: "ENG",
    gender: "male",
  }),
  womensSuperLeague: buildCompetitionIdentity({
    name: "Women's Super League",
    competitionType: "league",
    countryIso2: "GB",
    associationCode: "ENG",
    gender: "female",
  }),
} as const;
