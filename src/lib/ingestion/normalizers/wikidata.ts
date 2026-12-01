import type {
  CanonicalCountry,
  CanonicalPlayer,
  CanonicalStadium,
  CanonicalTeam,
} from "@/lib/ingestion/contracts";
import { normalizeCountryCode, normalizeName, nullIfEmpty, nullIfUnknownZero } from "./shared";

type LooseRecord = Record<string, unknown>;

function bindingValue(raw: LooseRecord, key: string): string | null {
  const node = raw[key] as LooseRecord | undefined;
  if (!node) return null;
  if (typeof node.value === "string") return node.value;
  return null;
}

export function normalizeWikidataCountryBinding(raw: LooseRecord): Partial<CanonicalCountry> {
  const iso2 = normalizeCountryCode(bindingValue(raw, "iso2") ?? bindingValue(raw, "countryCode"));
  const name = nullIfEmpty(bindingValue(raw, "countryLabel") ?? bindingValue(raw, "label"));
  return {
    providerCode: "wikidata",
    externalId: bindingValue(raw, "country") ?? bindingValue(raw, "item"),
    iso2: iso2 ?? undefined,
    name: name ?? "Unknown country",
  };
}

export function normalizeWikidataPlayerBinding(raw: LooseRecord): Partial<CanonicalPlayer> {
  const label = nullIfEmpty(bindingValue(raw, "playerLabel") ?? bindingValue(raw, "label"));
  const dob = bindingValue(raw, "dob");
  return {
    providerCode: "wikidata",
    externalId: bindingValue(raw, "player") ?? bindingValue(raw, "item"),
    displayName: label ?? "Unknown player",
    fullName: label ?? "Unknown player",
    dateOfBirth: dob && dob.length >= 10 ? dob.slice(0, 10) : null,
    nationalityIso2: normalizeCountryCode(bindingValue(raw, "nationalityCode"))
      ? [normalizeCountryCode(bindingValue(raw, "nationalityCode"))!]
      : undefined,
  };
}

export function normalizeWikidataTeamBinding(raw: LooseRecord): Partial<CanonicalTeam> {
  const label = nullIfEmpty(bindingValue(raw, "teamLabel") ?? bindingValue(raw, "label"));
  const slugSeed = normalizeName(label ?? "");
  return {
    providerCode: "wikidata",
    externalId: bindingValue(raw, "team") ?? bindingValue(raw, "item"),
    teamKind: bindingValue(raw, "instanceOf")?.includes("national") ? "national" : "club",
    name: label ?? "Unknown team",
    shortName: slugSeed ? slugSeed.slice(0, 12) : null,
    countryIso2: normalizeCountryCode(bindingValue(raw, "countryCode")),
  };
}

export function normalizeWikidataStadiumBinding(raw: LooseRecord): Partial<CanonicalStadium> {
  const label = nullIfEmpty(bindingValue(raw, "stadiumLabel") ?? bindingValue(raw, "label"));
  return {
    providerCode: "wikidata",
    externalId: bindingValue(raw, "stadium") ?? bindingValue(raw, "item"),
    name: label ?? "Unknown stadium",
    city: nullIfEmpty(bindingValue(raw, "cityLabel") ?? bindingValue(raw, "city")),
    countryIso2: normalizeCountryCode(bindingValue(raw, "countryCode")),
    capacity: nullIfUnknownZero(bindingValue(raw, "capacity")),
    latitude: nullIfUnknownZero(bindingValue(raw, "lat")),
    longitude: nullIfUnknownZero(bindingValue(raw, "lon")),
  };
}