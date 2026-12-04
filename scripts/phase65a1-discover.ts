/**
 * Phase 6.5A.1 identity discovery.
 * Reads production, writes evidence, and does not insert mappings or media.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { executeHttp } from "../src/lib/api-management/request-executor";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { decideReuseLicense, stripHtml } from "../src/lib/media/policy";
import {
  classifyBrandingImage,
  decideIdentity,
  planWikidataMapping,
  websiteHost,
  type CanonicalIdentity,
  type IdentityDecisionRecord,
  type TypePolicy,
  type WikidataCandidate,
} from "../src/lib/media/resolution";
import { assertPhase65a1Approvals } from "./phase65a1/approvals";
import { countedRequest, loadContinuedLedger, saveContinuedLedger } from "./phase65a1/ledger";

const OPS = join(process.cwd(), "docs", "ops");
const EXPECTED_PROPERTIES: Record<string, string> = {
  P31: "instance of",
  P279: "subclass of",
  P17: "country",
  P297: "ISO 3166-1 alpha-2 code",
  P856: "official website",
  P571: "inception",
  P115: "home venue",
  P154: "logo image",
  P41: "flag image",
  P641: "sport",
  P664: "organizer",
  P131: "located in the administrative territorial entity",
  P576: "dissolved, abolished or demolished date",
  P1448: "official name",
};
const CLASS_LABELS = [
  "association football club",
  "women's association football club",
  "men's national association football team",
  "association football league",
  "association football competition",
  "football federation",
];

type Binding = Record<string, { value?: string }>;
type LocalEntity = CanonicalIdentity & { priority: number; websiteUrl: string | null };

function quote(value: string) {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function urlVariants(value: string) {
  const host = websiteHost(value);
  if (!host) return [];
  const forms = [host, `www.${host}`].flatMap((name) => [`https://${name}`, `https://${name}/`, `http://${name}`, `http://${name}/`]);
  return [...new Set(forms)].filter((form) => form !== value.trim());
}

async function sparql(query: string) {
  const response = await executeHttp({
    providerCode: "wikidata",
    path: "sparql",
    query: { query, format: "json" },
    timeoutMs: 45_000,
    maxBytes: 2_000_000,
  });
  return response.json as { results?: { bindings?: Binding[] } };
}

function yearOf(value: string | undefined) {
  const match = /^(\d{4})/.exec(value ?? "");
  return match ? Number(match[1]) : null;
}

function qidOf(value: string | undefined) {
  return value?.split("/").pop() ?? null;
}

async function main() {
  assertPhase65a1Approvals();
  const featured = JSON.parse(await readFile(join(OPS, "phase63c4c-player-completeness.json"), "utf8")) as {
    featuredClubCoverage: Array<{ slug: string }>;
  };
  const featuredSlugs = featured.featuredClubCoverage.slice(0, 30).map((row) => row.slug);
  let ledger = await loadContinuedLedger();
  const { primary } = openPrimaryAndTestTargets();
  try {
    const clubs = await primary.sql<Array<Record<string, string | null>>>`
      select t.entity_id::text as entity_id, t.slug, t.name, t.founded_date::text as founded,
        co.iso2, cp.city, cp.website_url as website, s.name as stadium,
        case when t.slug = any(${featuredSlugs}) then 0 else 1 end as priority
      from core.teams t
      left join core.countries co on co.id = t.country_id
      left join core.club_profiles cp on cp.team_id = t.id
      left join core.stadiums s on s.id = cp.venue_stadium_id
      where t.team_kind = 'club'
        and (
          t.slug = any(${featuredSlugs})
          or exists (
            select 1 from core.competition_participants p
            join core.competition_seasons cs on cs.id = p.competition_season_id
            join core.competitions c on c.id = cs.competition_id
            where p.team_id = t.id
              and c.slug in ('premier-league','primera-division','serie-a','bundesliga','ligue-1','campeonato-brasileiro-s-rie-a','pro-league')
          )
        )
      order by priority, t.slug
      limit 100
    `;
    const competitions = await primary.sql<Array<Record<string, string | null>>>`
      select c.entity_id::text as entity_id, c.slug, c.name, c.competition_type as type,
        c.is_archived::text as archived, c.gender, co.iso2, cf.code as confederation
      from core.competitions c
      left join core.countries co on co.id = c.country_id
      left join core.confederations cf on cf.id = c.confederation_id
      where c.is_archived = false
      order by c.slug
    `;
    const nationals = await primary.sql<Array<Record<string, string | null>>>`
      select t.entity_id::text as entity_id, t.slug, t.name, p.fifa_code
      from core.teams t
      join core.national_team_profiles p on p.team_id = t.id
      where t.team_kind = 'national' and p.fifa_code is not null
      order by p.fifa_code
      limit 66
    `;
    const mappings = await primary.sql<Array<{ provider_code: string; entity_kind: string; external_id: string; canonical_entity_id: string }>>`
      select provider_code, entity_kind, external_id, canonical_entity_id::text as canonical_entity_id
      from ingestion.external_entity_ids
      where provider_code = 'wikidata'
    `;
    const aliasCounts = await primary.sql<Array<{ entity_id: string; aliases: number }>>`
      select canonical_entity_id::text as entity_id, count(*)::int as aliases
      from ingestion.entity_aliases
      group by 1
    `;
    if (clubs.length + competitions.length + nationals.length > 183) throw new Error("candidate set expanded");
    const present = (rows: Array<Record<string, string | null>>, key: string) => rows.filter((row) => row[key]).length;
    const coverage = {
      phase: "6.5a.1",
      at: new Date().toISOString(),
      candidateSet: { competitions: competitions.length, clubs: clubs.length, nationalTeams: nationals.length },
      clubs: {
        examined: clubs.length,
        country: present(clubs, "iso2"),
        city: present(clubs, "city"),
        founded: present(clubs, "founded"),
        website: present(clubs, "website"),
        stadium: present(clubs, "stadium"),
        featured: clubs.filter((row) => featuredSlugs.includes(row.slug ?? "")).length,
      },
      competitions: {
        examined: competitions.length,
        country: present(competitions, "iso2"),
        type: present(competitions, "type"),
        confederation: present(competitions, "confederation"),
        organizer: 0,
        website: 0,
        note: "Competitions have no organizer or official-website column. No name lookup was used to fill them.",
      },
      nationalTeams: {
        examined: nationals.length,
        fifaCode: present(nationals, "fifa_code"),
        newEvidence: 0,
        note: "No new non-name identity key was found. The 11 stored emblems were not requested again.",
      },
      aliases: aliasCounts.reduce((sum, row) => sum + Number(row.aliases), 0),
      existingWikidataMappings: mappings.length,
    };
    await writeFile(join(OPS, "phase65a1-identity-field-coverage.json"), JSON.stringify(coverage, null, 2));

    const variantsOnly = process.argv.includes("--variants");
    let verifiedIds = new Set<string>();
    let policy: TypePolicy = {
      clubClasses: [],
      rejectedClubClasses: [],
      menNationalClasses: [],
      competitionClasses: [],
      federationClasses: [],
    };
    if (!variantsOnly) {
    const propertyCall = await countedRequest(ledger, "wikidata-property-labels", () => sparql(`
      SELECT ?property ?propertyLabel ?propertyDescription WHERE {
        VALUES ?property { ${Object.keys(EXPECTED_PROPERTIES).map((id) => `wd:${id}`).join(" ")} }
        SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
      }
    `));
    ledger = propertyCall.ledger;
    const propertyRows = propertyCall.value?.results?.bindings ?? [];
    const verifiedProperties = propertyRows.flatMap((row) => {
      const id = qidOf(row.property?.value);
      const label = row.propertyLabel?.value ?? "";
      if (!id || EXPECTED_PROPERTIES[id] !== label) return [];
      return [{ id, label, description: row.propertyDescription?.value ?? null, verified: true }];
    });
    verifiedIds = new Set(verifiedProperties.map((item) => item.id));
    await writeFile(join(OPS, "phase65a1-wikidata-property-evidence.json"), JSON.stringify({
      phase: "6.5a.1",
      at: new Date().toISOString(),
      excluded: ["P3205"],
      expected: EXPECTED_PROPERTIES,
      returned: propertyRows.map((row) => ({ id: qidOf(row.property?.value), label: row.propertyLabel?.value ?? null })),
      verified: verifiedProperties,
      unverifiedAreUnused: true,
    }, null, 2));

    const classCall = await countedRequest(ledger, "wikidata-class-labels", () => sparql(`
      SELECT ?label (COUNT(DISTINCT ?item) AS ?count) WHERE {
        VALUES ?label { ${CLASS_LABELS.map((label) => `${quote(label)}@en`).join(" ")} }
        ?item rdfs:label ?label .
      } GROUP BY ?label
    `));
    ledger = classCall.ledger;
    const uniqueLabels = new Set((classCall.value?.results?.bindings ?? []).flatMap((row) => {
      const label = row.label?.value ?? "";
      return row.count?.value === "1" ? [label] : [];
    }));
    policy = {
      clubClasses: uniqueLabels.has("association football club") ? ["association football club"] : [],
      rejectedClubClasses: uniqueLabels.has("women's association football club") ? ["women's association football club"] : [],
      menNationalClasses: uniqueLabels.has("men's national association football team") ? ["men's national association football team"] : [],
      competitionClasses: ["association football league", "association football competition"].filter((label) => uniqueLabels.has(label)),
      federationClasses: uniqueLabels.has("football federation") ? ["football federation"] : [],
    };
    } else {
      const savedProperties = JSON.parse(await readFile(join(OPS, "phase65a1-wikidata-property-evidence.json"), "utf8")) as { verified?: Array<{ id: string }> };
      const savedDecisions = JSON.parse(await readFile(join(OPS, "phase65a1-identity-decisions.json"), "utf8")) as { policy?: TypePolicy };
      verifiedIds = new Set((savedProperties.verified ?? []).map((item) => item.id));
      if (savedDecisions.policy) policy = savedDecisions.policy;
    }

    const entities: LocalEntity[] = [
      ...competitions.map((row) => ({
        entityId: row.entity_id ?? "",
        entityKind: "competition" as const,
        slug: row.slug ?? "",
        name: row.name ?? "",
        countryCode: row.iso2,
        city: null,
        foundedYear: null,
        websiteHost: null,
        websiteUrl: null,
        stadiumName: null,
        organizerName: null,
        competitionType: row.type === "cup" ? "cup" as const : row.type === "league" ? "league" as const : null,
        confederationCode: row.confederation,
        gender: row.gender === "female" ? "women" as const : row.gender === "male" ? "men" as const : "unknown" as const,
        level: "unknown" as const,
        archived: row.archived === "true",
        existingWikidataId: null,
        providerIds: [],
        priority: 0,
      })),
      ...clubs.map((row) => ({
        entityId: row.entity_id ?? "",
        entityKind: "club" as const,
        slug: row.slug ?? "",
        name: row.name ?? "",
        countryCode: row.iso2,
        city: row.city,
        foundedYear: yearOf(row.founded ?? undefined),
        websiteHost: websiteHost(row.website),
        websiteUrl: row.website,
        stadiumName: row.stadium,
        organizerName: null,
        competitionType: null,
        confederationCode: null,
        gender: "unknown" as const,
        level: "unknown" as const,
        archived: false,
        existingWikidataId: null,
        providerIds: [],
        priority: Number(row.priority ?? 1),
      })),
    ];
    const owners = Object.fromEntries(mappings.map((row) => [row.external_id, row.canonical_entity_id]));
    const decisions: Array<IdentityDecisionRecord & { slug?: string | null; verifiedAt?: string }> = [];
    const candidatesOut = [];
    const foundByEntity = new Map<string, WikidataCandidate[]>();
    if (!verifiedIds.has("P856") || policy.clubClasses.length === 0) {
      for (const entity of entities) {
        decisions.push(decideIdentity({ canonical: entity, candidates: [], policy, qidOwners: owners }));
      }
    } else {
      const lookup = entities
        .filter((entity) => entity.websiteUrl && entity.websiteHost)
        .sort((a, b) => a.priority - b.priority)
        .flatMap((entity) => (variantsOnly ? urlVariants(entity.websiteUrl ?? "") : [entity.websiteUrl ?? ""]).map((url) => url));
      const byHost = new Map<string, WikidataCandidate[]>();
      const batchSize = variantsOnly ? 40 : 15;
      for (let offset = 0; offset < lookup.length && ledger.requests < 180; offset += batchSize) {
        const slice = lookup.slice(offset, offset + batchSize);
        const call = await countedRequest(ledger, variantsOnly ? "wikidata-website-variant" : "wikidata-official-website", () => sparql(`
          SELECT ?item ?itemLabel ?website ?classLabel ?countryCode ?inception ?cityLabel ?stadiumLabel ?logo ?flag ?organizerLabel WHERE {
            VALUES ?website { ${slice.map((url) => quote(url)).join(" ")} }
            ?item wdt:P856 ?website .
            OPTIONAL { ?item wdt:P31 ?class . ?class rdfs:label ?classLabel FILTER(LANG(?classLabel) = "en") }
            ${verifiedIds.has("P17") && verifiedIds.has("P297") ? "OPTIONAL { ?item wdt:P17 ?country . ?country wdt:P297 ?countryCode }" : ""}
            ${verifiedIds.has("P571") ? "OPTIONAL { ?item wdt:P571 ?inception }" : ""}
            ${verifiedIds.has("P131") ? "OPTIONAL { ?item wdt:P131 ?city . ?city rdfs:label ?cityLabel FILTER(LANG(?cityLabel) = \"en\") }" : ""}
            ${verifiedIds.has("P115") ? "OPTIONAL { ?item wdt:P115 ?stadium . ?stadium rdfs:label ?stadiumLabel FILTER(LANG(?stadiumLabel) = \"en\") }" : ""}
            ${verifiedIds.has("P154") ? "OPTIONAL { ?item wdt:P154 ?logo }" : ""}
            ${verifiedIds.has("P41") ? "OPTIONAL { ?item wdt:P41 ?flag }" : ""}
            ${verifiedIds.has("P664") ? "OPTIONAL { ?item wdt:P664 ?organizer . ?organizer rdfs:label ?organizerLabel FILTER(LANG(?organizerLabel) = \"en\") }" : ""}
            SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
          }
        `));
        ledger = call.ledger;
        const grouped = new Map<string, Binding[]>();
        for (const row of call.value?.results?.bindings ?? []) {
          const id = row.item?.value ?? "";
          grouped.set(id, [...(grouped.get(id) ?? []), row]);
        }
        for (const [id, rows] of grouped) {
          const first = rows[0];
          if (!first) continue;
          const classes = [...new Set(rows.map((row) => row.classLabel?.value).filter((value): value is string => Boolean(value)))];
          const countries = [...new Set(rows.map((row) => row.countryCode?.value).filter((value): value is string => Boolean(value)))];
          const logo = rows.map((row) => row.logo?.value).find((value) => value && !/flag of/i.test(value)) ?? rows.find((row) => row.logo?.value)?.logo?.value ?? null;
          const candidate: WikidataCandidate = {
            qid: qidOf(id) ?? "",
            classes,
            countryCode: countries.length === 1 ? countries[0] ?? null : null,
            city: first.cityLabel?.value ?? null,
            foundedYear: yearOf(first.inception?.value),
            websiteHost: websiteHost(first.website?.value),
            stadiumName: first.stadiumLabel?.value ?? null,
            organizerName: first.organizerLabel?.value ?? null,
            competitionType: null,
            confederationCode: null,
            gender: classes.some((label) => /women/i.test(label)) ? "women" : "unknown",
            level: classes.some((label) => /youth/i.test(label)) ? "youth" : classes.some((label) => /reserve/i.test(label)) ? "reserve" : "unknown",
            defunct: false,
            names: [first.itemLabel?.value ?? ""],
            logoTitle: logo ? decodeURIComponent(logo.split("/").pop() ?? "").replace(/_/g, " ") : null,
            flagTitle: first.flag?.value ? decodeURIComponent(first.flag.value.split("/").pop() ?? "").replace(/_/g, " ") : null,
            providerValues: [],
            evidenceUrls: [`https://www.wikidata.org/wiki/${qidOf(id)}`],
            revision: null,
          };
          const host = candidate.websiteHost ?? "";
          byHost.set(host, [...(byHost.get(host) ?? []), candidate]);
        }
      }
      for (const entity of entities) {
        const found = entity.websiteHost ? byHost.get(entity.websiteHost) ?? [] : [];
        foundByEntity.set(entity.entityId, found);
        const decision = decideIdentity({ canonical: entity, candidates: found, policy, qidOwners: owners });
        decisions.push({ ...decision, slug: entity.slug, verifiedAt: new Date().toISOString() });
        candidatesOut.push({ entityId: entity.entityId, slug: entity.slug, candidateCount: found.length, qids: found.map((item) => item.qid) });
      }
    }
    for (const national of nationals) {
      decisions.push({
        entityId: national.entity_id ?? "",
        entityKind: "national_team" as const,
        status: "insufficient_evidence" as const,
        proposedQid: null,
        method: null,
        matching: [],
        contradictory: [],
        missing: ["new_identity_evidence"],
        evidenceUrls: [],
        revision: null,
        explanation: "No new identity key was available. Existing emblems stay in place and flags stay excluded.",
        reviewScore: null,
        slug: national.slug,
        verifiedAt: new Date().toISOString(),
      });
    }
    const licenses: Array<Record<string, unknown>> = [];
    const verified = decisions.filter((decision) => (decision.status === "verified_exact" || decision.status === "verified_composite") && decision.proposedQid);
    const pending = verified.flatMap((decision) => {
      const candidate = (foundByEntity.get(decision.entityId) ?? []).find((item) => item.qid === decision.proposedQid);
      if (!candidate) return [];
      const classification = classifyBrandingImage(candidate);
      if (classification !== "logo_property" || !candidate.logoTitle) {
        licenses.push({ entityId: decision.entityId, qid: decision.proposedQid, classification, accepted: false });
        return [];
      }
      return [{ decision, fileName: candidate.logoTitle.replace(/^File:/, "") }];
    });
    for (let offset = 0; offset < pending.length && ledger.requests < 200; offset += 20) {
      const slice = pending.slice(offset, offset + 20);
      const infoCall = await countedRequest(ledger, "commons-imageinfo", async () => {
        const response = await executeHttp({
          providerCode: "wikimedia_commons",
          path: "w/api.php",
          query: {
            action: "query",
            format: "json",
            prop: "imageinfo",
            iiprop: "url|mime|size|extmetadata",
            titles: slice.map((item) => `File:${item.fileName}`).join("|"),
          },
        });
        return response.json as { query?: { pages?: Record<string, { title?: string; imageinfo?: Array<{ url?: string; extmetadata?: Record<string, { value?: string }> }> }> } };
      });
      ledger = infoCall.ledger;
      const pages = Object.values(infoCall.value?.query?.pages ?? {});
      for (const item of slice) {
        const page = pages.find((entry) => (entry.title ?? "").replace(/_/g, " ").toLowerCase() === `file:${item.fileName}`.toLowerCase());
        const metadata = page?.imageinfo?.[0]?.extmetadata ?? {};
        const license = decideReuseLicense({
          shortName: metadata.LicenseShortName?.value ?? null,
          licenseUrl: metadata.LicenseUrl?.value ?? null,
          author: metadata.Artist?.value ?? null,
        });
        licenses.push({
          entityId: item.decision.entityId,
          qid: item.decision.proposedQid,
          file: page?.title ?? item.fileName,
          sourceUrl: page?.imageinfo?.[0]?.url ?? null,
          author: stripHtml(metadata.Artist?.value ?? ""),
          shortName: metadata.LicenseShortName?.value ?? null,
          licenseUrl: metadata.LicenseUrl?.value ?? null,
          accepted: license.accepted,
          reason: license.accepted ? null : license.reason,
          classification: "logo_property",
        });
      }
    }
    const mappingPlans = verified.map((decision) => planWikidataMapping({
      decision,
      entityKind: decision.entityKind,
      existing: mappings.map((row) => ({
        providerCode: row.provider_code,
        entityKind: row.entity_kind,
        externalId: row.external_id,
        canonicalEntityId: row.canonical_entity_id,
      })),
    }));
    await writeFile(join(OPS, "phase65a1-identity-decisions.json"), JSON.stringify({
      phase: "6.5a.1",
      policy,
      counts: decisions.reduce<Record<string, number>>((sum, decision) => ({ ...sum, [decision.status]: (sum[decision.status] ?? 0) + 1 }), {}),
      decisions,
    }, null, 2));
    await writeFile(join(OPS, "phase65a1-identity-candidates.json"), JSON.stringify({ phase: "6.5a.1", candidates: candidatesOut }, null, 2));
    await writeFile(join(OPS, "phase65a1-license-evidence.json"), JSON.stringify({
      phase: "6.5a.1",
      filesInspected: licenses.length,
      items: licenses,
      note: "Identity verification is not image-license permission. Commons files are checked individually before any upload.",
    }, null, 2));
    await writeFile(join(OPS, "phase65a1-mapping-evidence.json"), JSON.stringify({
      phase: "6.5a.1",
      planned: mappingPlans,
      inserted: 0,
      productionWrites: 0,
    }, null, 2));
    await saveContinuedLedger(ledger);
    console.log(JSON.stringify({
      ok: true,
      requests: ledger.requests,
      failed: ledger.failed,
      retries: ledger.retries,
      verified: verified.length,
      decisions: decisions.length,
      websites: coverage.clubs.website,
    }));
  } finally {
    await primary.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "discover_failed";
  console.log(JSON.stringify({ ok: false, message: message.slice(0, 300) }));
  process.exit(1);
});
