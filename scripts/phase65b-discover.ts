/**
 * Phase 6.5B player identity and photograph discovery.
 * Reads production. Does not insert mappings, media rows, or R2 objects.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { executeHttp } from "../src/lib/api-management/request-executor";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { optimizeBrandingImage } from "../src/lib/media/optimize";
import { namesCompatible } from "../src/lib/media/resolution";
import { attributionText, decideReuseLicense, stripHtml } from "../src/lib/media/policy";
import {
  classifyPlayerPhotograph,
  decidePlayerIdentity,
  type PlayerCandidate,
  type PlayerCanonical,
  type PlayerTypePolicy,
} from "../src/lib/media/player-resolution";
import { assertApprovedImageUrl, assertRedirectTarget, assertSafeImageBytes } from "../src/lib/media/security";
import { assertPhase65bApprovals } from "./phase65b/approvals";
import { countedPlayerRequest, loadPlayerLedger } from "./phase65b/ledger";

const OPS = join(process.cwd(), "docs", "ops");
const CACHE = join(process.cwd(), ".tmp", "phase65b");
const EXPECTED_PROPERTIES: Record<string, string> = {
  P31: "instance of",
  P106: "occupation",
  P641: "sport",
  P569: "date of birth",
  P27: "country of citizenship",
  P19: "place of birth",
  P54: "member of sports team",
  P18: "image",
  P1448: "official name",
  P297: "ISO 3166-1 alpha-2 code",
};
const CLASS_LABELS = ["human", "association football player"];
const PLAYER_LIMIT = 32;

type Binding = Record<string, { value?: string }>;
type LocalPlayer = {
  entity_id: string;
  full_name: string;
  display_name: string | null;
  dob: string;
  place_of_birth: string | null;
  nationalities: string[];
  clubs: Array<{ clubName: string; startDate: string | null }>;
};

function qidOf(value: string | undefined) {
  const match = value?.match(/Q\d+$/);
  return match?.[0] ?? null;
}

function asArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return Array.isArray(parsed) ? parsed as T[] : [];
    } catch {
      return [];
    }
  }
  return [];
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

async function downloadApproved(rawUrl: string) {
  let current = assertApprovedImageUrl(rawUrl);
  for (let hop = 0; hop < 3; hop += 1) {
    const response = await fetch(current, {
      redirect: "manual",
      headers: { "User-Agent": "FootballHub/0.1 (phase65b player photographs)" },
      signal: AbortSignal.timeout(30_000),
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new Error("unsafe_redirect");
      current = assertRedirectTarget(location, current);
      continue;
    }
    if (!response.ok) throw new Error(`http_${response.status}`);
    const length = Number(response.headers.get("content-length") ?? "0");
    if (length > 2_000_000) throw new Error("oversized_or_empty");
    const bytes = Buffer.from(await response.arrayBuffer());
    assertSafeImageBytes(bytes, { maxBytes: 2_000_000 });
    return bytes;
  }
  throw new Error("unsafe_redirect");
}

function addUnique(list: string[], value: string | null | undefined) {
  if (!value) return;
  if (!list.includes(value)) list.push(value);
}

async function main() {
  assertPhase65bApprovals();
  const capacity = JSON.parse(await (await import("node:fs/promises")).readFile(join(OPS, "phase65b-capacity-evidence.json"), "utf8")) as { productionAllowed?: boolean };
  if (capacity.productionAllowed !== true) throw new Error("capacity gate is closed");
  const featured = JSON.parse(await (await import("node:fs/promises")).readFile(join(OPS, "phase63c4c-player-completeness.json"), "utf8")) as {
    featuredClubCoverage: Array<{ slug: string }>;
  };
  const featuredSlugs = featured.featuredClubCoverage.slice(0, 30).map((row) => row.slug);
  let ledger = await loadPlayerLedger();
  const { primary } = openPrimaryAndTestTargets();
  try {
    const rows = await primary.sql<Array<Record<string, unknown>>>`
      select p.entity_id::text as entity_id, p.full_name, p.display_name, p.date_of_birth::text as dob, p.place_of_birth,
        coalesce((
          select json_agg(distinct c.iso2) from core.player_nationalities n
          join core.countries c on c.id = n.country_id
          where n.player_id = p.id
        ), '[]'::json) as nationalities,
        coalesce((
          select json_agg(json_build_object('clubName', t.name, 'startDate', m.start_date::text))
          from core.player_season_memberships m
          join core.teams t on t.id = m.team_id
          where m.player_id = p.id and m.start_date is not null
        ), '[]'::json) as clubs
      from core.players p
      where p.date_of_birth is not null
        and exists (
          select 1 from core.player_season_memberships m
          join core.teams t on t.id = m.team_id
          where m.player_id = p.id and t.slug = any(${featuredSlugs})
        )
        and exists (
          select 1 from ingestion.external_entity_ids e
          where e.canonical_entity_id = p.entity_id and e.provider_code in ('football_data', 'api_football')
        )
      order by
        (exists (select 1 from core.player_nationalities n where n.player_id = p.id)) desc,
        (p.place_of_birth is not null) desc,
        p.full_name
      limit ${PLAYER_LIMIT}
    `;
    const players: LocalPlayer[] = rows.flatMap((row) => {
      const dob = String(row.dob ?? "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return [];
      return [{
        entity_id: String(row.entity_id),
        full_name: String(row.full_name),
        display_name: row.display_name ? String(row.display_name) : null,
        dob,
        place_of_birth: row.place_of_birth ? String(row.place_of_birth) : null,
        nationalities: asArray<string>(row.nationalities).filter((item) => typeof item === "string"),
        clubs: asArray<{ clubName?: string; startDate?: string | null }>(row.clubs).flatMap((item) => item.clubName
          ? [{ clubName: item.clubName, startDate: item.startDate ?? null }]
          : []),
      }];
    });

    const retainedProperties = JSON.parse(await (await import("node:fs/promises")).readFile(join(OPS, "phase65b-wikidata-property-evidence.json"), "utf8").catch(() => "null")) as {
      verified?: Array<{ id: string; label: string; description?: string | null }>;
      classCounts?: Array<{ label: string | null; count: string | null }>;
      classItems?: Array<{ label: string; qid: string; description: string | null }>;
      humanTypeRows?: Array<{ qid: string; classQid: string | null; classLabel: string | null }>;
    } | null;
    const retainedVerified = (retainedProperties?.verified ?? []).filter((item) => EXPECTED_PROPERTIES[item.id] === item.label);
    let propertyRows: Binding[] = [];
    let verifiedProperties = retainedVerified.map((item) => ({ ...item, verified: true }));
    if (verifiedProperties.length !== Object.keys(EXPECTED_PROPERTIES).length) {
      const propertyCall = await countedPlayerRequest(ledger, "wikidata-player-property-labels", () => sparql(`
        SELECT ?property ?propertyLabel ?propertyDescription WHERE {
          VALUES ?property { ${Object.keys(EXPECTED_PROPERTIES).map((id) => `wd:${id}`).join(" ")} }
          SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
        }
      `));
      ledger = propertyCall.ledger;
      propertyRows = propertyCall.value?.results?.bindings ?? [];
      verifiedProperties = propertyRows.flatMap((row) => {
        const id = row.property?.value?.match(/P\d+$/)?.[0] ?? null;
        const label = row.propertyLabel?.value ?? "";
        if (!id || EXPECTED_PROPERTIES[id] !== label) return [];
        return [{ id, label, description: row.propertyDescription?.value ?? null, verified: true }];
      });
    }
    const verifiedIds = new Set(verifiedProperties.map((item) => item.id));
    await writeFile(join(OPS, "phase65b-wikidata-property-evidence.json"), JSON.stringify({
      phase: "6.5b",
      at: new Date().toISOString(),
      excluded: ["P3205"],
      footballDataPropertySearchRepeated: false,
      expected: EXPECTED_PROPERTIES,
      returned: propertyRows.map((row) => ({ id: row.property?.value?.match(/P\d+$/)?.[0] ?? null, label: row.propertyLabel?.value ?? null })),
      verified: verifiedProperties,
      unverifiedAreUnused: true,
      providerIdentifierProperties: [],
      note: "No football-data.org or API-Football player property was queried. An unverified identifier property cannot authorize an exact mapping.",
    }, null, 2));

    const required = ["P31", "P106", "P569", "P27", "P297", "P54", "P18"].filter((id) => !verifiedIds.has(id));
    let classBindings: Binding[] = (retainedProperties?.classCounts ?? []).map((row) => ({ label: { value: row.label ?? undefined }, count: { value: row.count ?? undefined } }));
    const classItems: Array<{ label: string; qid: string; description: string | null }> = retainedProperties?.classItems ?? [];
    if (classBindings.length === 0) {
    const classCall = await countedPlayerRequest(ledger, "wikidata-player-class-labels", () => sparql(`
      SELECT ?label (COUNT(DISTINCT ?item) AS ?count) WHERE {
        VALUES ?label { ${CLASS_LABELS.map((label) => `${JSON.stringify(label)}@en`).join(" ")} }
        ?item rdfs:label ?label .
      } GROUP BY ?label
    `));
    ledger = classCall.ledger;
    classBindings = classCall.value?.results?.bindings ?? [];
    }
    const uniqueLabels = new Set(classBindings.flatMap((row) => row.count?.value === "1" && row.label?.value ? [row.label.value] : []));
    if (classItems.length === 0 && uniqueLabels.size < CLASS_LABELS.length) {
      const itemCall = await countedPlayerRequest(ledger, "wikidata-player-class-items", () => sparql(`
        SELECT ?item ?label ?itemDescription WHERE {
          VALUES ?label { ${CLASS_LABELS.map((label) => `${JSON.stringify(label)}@en`).join(" ")} }
          ?item rdfs:label ?label .
          SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
        } LIMIT 30
      `));
      ledger = itemCall.ledger;
      for (const row of itemCall.value?.results?.bindings ?? []) {
        const qid = qidOf(row.item?.value);
        if (!qid || !row.label?.value) continue;
        classItems.push({ label: row.label.value, qid, description: row.itemDescription?.value ?? null });
      }
    }
    const singleClass = (label: string) => {
      const matches = classItems.filter((item) => item.label === label);
      return matches.length === 1 ? matches[0]! : null;
    };
    let humanClass: { label: string; qid: string | null } | null = uniqueLabels.has("human") ? { label: "human", qid: null } : singleClass("human");
    const playerClass = uniqueLabels.has("association football player") ? { label: "association football player", qid: classItems.find((item) => item.label === "association football player")?.qid ?? null } : singleClass("association football player");
    const humanLabelItems = classItems.filter((item) => item.label === "human");
    let humanTypeRows = retainedProperties?.humanTypeRows ?? [];
    if (!humanClass && humanTypeRows.length === 0 && humanLabelItems.length > 1 && verifiedIds.has("P31")) {
      const classUse = await countedPlayerRequest(ledger, "wikidata-human-label-types", () => sparql(`
        SELECT ?item ?class ?classLabel WHERE {
          VALUES ?item { ${humanLabelItems.map((item) => `wd:${item.qid}`).join(" ")} }
          ?item wdt:P31 ?class .
          SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
        } LIMIT 100
      `));
      ledger = classUse.ledger;
      humanTypeRows = (classUse.value?.results?.bindings ?? []).flatMap((row) => {
        const qid = qidOf(row.item?.value);
        return qid ? [{ qid, classQid: qidOf(row.class?.value), classLabel: row.classLabel?.value ?? null }] : [];
      });
    }
    if (!humanClass && humanTypeRows.length > 0 && humanTypeRows.length < 100) {
      const humanQids = new Set(humanLabelItems.map((item) => item.qid));
      const usedAsClass = [...new Set(humanTypeRows.flatMap((row) => row.classQid && humanQids.has(row.classQid) && row.qid !== row.classQid ? [row.classQid] : []))];
      const chosen = usedAsClass.length === 1 ? humanLabelItems.find((item) => item.qid === usedAsClass[0]) ?? null : null;
      const fictional = chosen?.description ? /depicted|race in|universe/i.test(chosen.description) : false;
      if (chosen && !fictional) humanClass = { label: "human", qid: chosen.qid };
    }
    const policy: PlayerTypePolicy = {
      humanClasses: humanClass ? [humanClass.label] : [],
      footballOccupations: playerClass ? [playerClass.label] : [],
    };
    const identityReady = required.length === 0 && policy.humanClasses.length === 1 && policy.footballOccupations.length === 1;
    const humanRef = humanClass?.qid ? `wd:${humanClass.qid}` : null;
    const playerRef = playerClass?.qid ? `wd:${playerClass.qid}` : null;
    await writeFile(join(OPS, "phase65b-wikidata-property-evidence.json"), JSON.stringify({
      phase: "6.5b",
      at: new Date().toISOString(),
      excluded: ["P3205"],
      footballDataPropertySearchRepeated: false,
      expected: EXPECTED_PROPERTIES,
      returned: propertyRows.map((row) => ({ id: row.property?.value?.match(/P\d+$/)?.[0] ?? null, label: row.propertyLabel?.value ?? null })),
      verified: verifiedProperties,
      classCounts: classBindings.map((row) => ({ label: row.label?.value ?? null, count: row.count?.value ?? null })),
      classItems,
      humanTypeRows,
      humanClass,
      playerClass,
      unverifiedAreUnused: true,
      providerIdentifierProperties: [],
      note: "No football-data.org or API-Football player property was queried. An unverified identifier property cannot authorize an exact mapping.",
    }, null, 2));

    const byQid = new Map<string, PlayerCandidate>();
    const truncatedDays = new Set<string>();
    if (identityReady) {
      const days = [...new Set(players.map((player) => player.dob))];
      for (let offset = 0; offset < days.length; offset += 4) {
        const slice = days.slice(offset, offset + 4);
        const values = slice.map((day) => JSON.stringify(day)).join(" ");
        const call = await countedPlayerRequest(ledger, "wikidata-player-birth-date", () => sparql(`
          SELECT DISTINCT ?item ?itemLabel ?dob ?precision ?countryCode ?birthLabel ?image ?officialName WHERE {
            VALUES ?day { ${values} }
            ?item p:P569 ?dobStatement .
            ?dobStatement ps:P569 ?dob .
            ?dobStatement psv:P569 ?dobValue .
            ?dobValue wikibase:timePrecision ?precision .
            FILTER(?precision = 11)
            FILTER(STRSTARTS(STR(?dob), ?day))
            ${humanRef ? `?item wdt:P31 ${humanRef} .` : `?item wdt:P31 ?class . ?class rdfs:label "human"@en .`}
            ${playerRef ? `?item wdt:P106 ${playerRef} .` : `?item wdt:P106 ?occupation . ?occupation rdfs:label "association football player"@en .`}
            OPTIONAL { ?item wdt:P27 ?country . ?country wdt:P297 ?countryCode }
            OPTIONAL { ?item wdt:P19 ?birth . ?birth rdfs:label ?birthLabel . FILTER(LANG(?birthLabel) = "en") }
            OPTIONAL { ?item wdt:P18 ?image }
            OPTIONAL { ?item wdt:P1448 ?officialName . FILTER(LANG(?officialName) = "en") }
            SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
          } LIMIT 500
        `));
        ledger = call.ledger;
        const bindings = call.value?.results?.bindings ?? [];
        if (!call.value || bindings.length >= 500) slice.forEach((day) => truncatedDays.add(day));
        for (const row of bindings) {
          const qid = qidOf(row.item?.value);
          const precision = Number(row.precision?.value ?? "0");
          const day = (row.dob?.value ?? "").slice(0, 10);
          if (!qid || precision !== 11 || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
          const existing = byQid.get(qid) ?? {
            qid,
            classes: ["human"],
            occupations: ["association football player"],
            dateOfBirth: day,
            birthPrecision: "day" as const,
            nationalityCodes: [],
            birthplace: null,
            teams: [],
            names: [],
            imageTitle: null,
            providerValues: [],
            evidenceUrls: [`https://www.wikidata.org/wiki/${qid}`],
            revision: null,
          };
          addUnique(existing.names, row.itemLabel?.value ?? null);
          addUnique(existing.names, row.officialName?.value ?? null);
          addUnique(existing.nationalityCodes, row.countryCode?.value ?? null);
          existing.birthplace ??= row.birthLabel?.value ?? null;
          if (!existing.imageTitle && row.image?.value) existing.imageTitle = decodeURIComponent(row.image.value.split("/").pop() ?? "") || null;
          byQid.set(qid, existing);
        }
      }
      const namedQids = new Set<string>();
      for (const player of players) {
        if (truncatedDays.has(player.dob)) continue;
        for (const candidate of byQid.values()) {
          const nameMatches = candidate.dateOfBirth === player.dob && candidate.names.some((name) => namesCompatible(player.full_name, name) || Boolean(player.display_name && namesCompatible(player.display_name, name)));
          if (nameMatches) namedQids.add(candidate.qid);
        }
      }
      const qids = [...namedQids];
      for (let offset = 0; offset < qids.length; offset += 40) {
        const slice = qids.slice(offset, offset + 40);
        const call = await countedPlayerRequest(ledger, "wikidata-player-teams", () => sparql(`
          SELECT ?item ?teamLabel WHERE {
            VALUES ?item { ${slice.map((qid) => `wd:${qid}`).join(" ")} }
            ?item wdt:P54 ?team .
            ?team rdfs:label ?teamLabel . FILTER(LANG(?teamLabel) = "en")
          } LIMIT 800
        `));
        ledger = call.ledger;
        for (const row of call.value?.results?.bindings ?? []) {
          const candidate = byQid.get(qidOf(row.item?.value) ?? "");
          if (candidate) addUnique(candidate.teams, row.teamLabel?.value ?? null);
        }
      }
    }

    const decisions: Array<Record<string, unknown> & { entityId: string; proposedQid: string | null; status: string; name: string }> = [];
    const candidates: Array<{ entityId: string; name: string; dateOfBirth: string; candidateCount: number; chosen: { qid: string; names: string[]; dateOfBirth: string | null; nationalities: string[]; birthplace: string | null; teams: string[]; imageTitle: string | null } | null }> = [];
    for (const player of players) {
      const canonical: PlayerCanonical = {
        entityId: player.entity_id,
        name: player.full_name,
        aliases: player.display_name && player.display_name !== player.full_name ? [player.display_name] : [],
        dateOfBirth: player.dob,
        nationalityCodes: player.nationalities,
        birthplace: player.place_of_birth,
        clubHistory: player.clubs,
        existingWikidataId: null,
        providerIds: [],
      };
      const pool = identityReady && !truncatedDays.has(player.dob)
        ? [...byQid.values()].filter((candidate) => candidate.dateOfBirth === player.dob)
        : [];
      const decision = !identityReady
        ? { entityId: player.entity_id, proposedQid: null, status: "insufficient_evidence" as const, method: null, matching: [], contradictory: [], missing: required, evidenceUrls: [], revision: null, explanation: "A required property or class label was not verified, so no identity was accepted." }
        : truncatedDays.has(player.dob)
          ? { entityId: player.entity_id, proposedQid: null, status: "insufficient_evidence" as const, method: null, matching: [], contradictory: [], missing: ["complete_candidate_page"], evidenceUrls: [], revision: null, explanation: "The birth-date query reached its result limit, so the candidate set is incomplete." }
          : decidePlayerIdentity({ canonical, candidates: pool, policy });
      decisions.push({ ...decision, name: player.full_name, dateOfBirth: player.dob });
      const chosen = pool.find((candidate) => candidate.qid === decision.proposedQid) ?? null;
      candidates.push({
        entityId: player.entity_id,
        name: player.full_name,
        dateOfBirth: player.dob,
        candidateCount: pool.length,
        chosen: chosen ? { qid: chosen.qid, names: chosen.names, dateOfBirth: chosen.dateOfBirth, nationalities: chosen.nationalityCodes, birthplace: chosen.birthplace, teams: chosen.teams, imageTitle: chosen.imageTitle } : null,
      });
    }

    const accepted = [];
    const licenses = [];
    let subjectRejections = 0;
    let licenseRejections = 0;
    let downloadFailures = 0;
    let originalBytes = 0;
    let optimizedBytes = 0;
    const verified = decisions.filter((decision) => decision.status === "verified_exact" || decision.status === "verified_composite");
    const pending = verified.flatMap((decision) => {
      const chosen = candidates.find((item) => item.entityId === decision.entityId)?.chosen;
      if (!chosen?.imageTitle) return [];
      return [{ decision, fileName: chosen.imageTitle }];
    });

    for (let offset = 0; offset < pending.length; offset += 20) {
      const slice = pending.slice(offset, offset + 20);
      const infoCall = await countedPlayerRequest(ledger, "commons-player-imageinfo", async () => {
        const response = await executeHttp({
          providerCode: "wikimedia_commons",
          path: "w/api.php",
          query: {
            action: "query",
            format: "json",
            prop: "imageinfo",
            iiprop: "url|mime|size|extmetadata",
            titles: slice.map((item) => `File:${item.fileName.replace(/ /g, "_")}`).join("|"),
          },
        });
        return response.json as { query?: { pages?: Record<string, { title?: string; imageinfo?: Array<Record<string, unknown>> }> } };
      });
      ledger = infoCall.ledger;
      const pages = Object.values(infoCall.value?.query?.pages ?? {});
      for (const item of slice) {
        const wanted = `file:${item.fileName}`.replace(/_/g, " ").toLowerCase();
        const page = pages.find((entry) => (entry.title ?? "").replace(/_/g, " ").toLowerCase() === wanted);
        const info = page?.imageinfo?.[0];
        const metadata = (info?.extmetadata ?? {}) as Record<string, { value?: string }>;
        const description = stripHtml(metadata.ImageDescription?.value ?? null);
        const objectName = stripHtml(metadata.ObjectName?.value ?? null);
        const classification = classifyPlayerPhotograph({
          title: `${page?.title ?? item.fileName} ${objectName ?? ""}`,
          description,
          playerName: item.decision.name,
        });
        if (classification !== "individual_portrait") {
          subjectRejections += 1;
          licenses.push({ entityId: item.decision.entityId, qid: item.decision.proposedQid, file: page?.title ?? item.fileName, classification, accepted: false, reason: classification });
          continue;
        }
        const usage = stripHtml(metadata.UsageTerms?.value ?? null) ?? "";
        if (/non-commercial|fair use|all rights reserved/i.test(usage)) {
          licenseRejections += 1;
          licenses.push({ entityId: item.decision.entityId, qid: item.decision.proposedQid, file: page?.title ?? item.fileName, accepted: false, reason: "restricted_usage_terms" });
          continue;
        }
        const license = decideReuseLicense({
          shortName: metadata.LicenseShortName?.value ?? null,
          licenseUrl: metadata.LicenseUrl?.value ?? null,
          author: metadata.Artist?.value ?? null,
        });
        licenses.push({
          entityId: item.decision.entityId,
          qid: item.decision.proposedQid,
          file: page?.title ?? item.fileName,
          filePage: page?.title ? `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title)}` : null,
          shortName: metadata.LicenseShortName?.value ?? null,
          licenseUrl: metadata.LicenseUrl?.value ?? null,
          author: stripHtml(metadata.Artist?.value ?? null),
          description,
          classification,
          accepted: license.accepted,
          reason: license.accepted ? null : license.reason,
        });
        if (!license.accepted) {
          licenseRejections += 1;
          continue;
        }
        const url = typeof info?.url === "string" ? info.url : null;
        if (!url || ledger.requests >= 200) {
          downloadFailures += url ? 0 : 1;
          continue;
        }
        const download = await countedPlayerRequest(ledger, "commons-player-file", () => downloadApproved(url));
        ledger = download.ledger;
        if (!Buffer.isBuffer(download.value)) {
          downloadFailures += 1;
          continue;
        }
        try {
          const image = await optimizeBrandingImage({ bytes: download.value, modificationAllowed: license.modificationAllowed });
          if (image.width && image.width > 512 || image.height && image.height > 512) throw new Error("optimized_edge_exceeded");
          await mkdir(CACHE, { recursive: true });
          await writeFile(join(CACHE, `${image.optimizedHash}.webp`), image.bytes);
          originalBytes += download.value.length;
          optimizedBytes += image.bytes.length;
          const author = stripHtml(metadata.Artist?.value ?? null);
          accepted.push({
            entityId: item.decision.entityId,
            qid: item.decision.proposedQid,
            name: item.decision.name,
            filePage: `https://commons.wikimedia.org/wiki/${encodeURIComponent(page?.title ?? `File:${item.fileName}`)}`,
            sourceUrl: url,
            sourceFileId: page?.title ?? `File:${item.fileName}`,
            author,
            license: license.license,
            licenseUrl: license.licenseUrl,
            attribution: attributionText({ author, license: license.license, licenseUrl: license.licenseUrl }),
            trademarkNotice: license.trademarkNotice,
            modification: image.modified ? "resized_inside_512_webp" : "unmodified_original",
            originalHash: image.originalHash,
            optimizedHash: image.optimizedHash,
            mimeType: image.mimeType,
            width: image.width,
            height: image.height,
            byteSize: image.bytes.length,
            originalBytes: download.value.length,
            originalWidth: typeof info?.width === "number" ? info.width : null,
            originalHeight: typeof info?.height === "number" ? info.height : null,
            subjectEvidence: { title: page?.title ?? item.fileName, description, objectName },
          });
        } catch {
          downloadFailures += 1;
        }
      }
    }

    const counts = {
      queried: players.length,
      notQueried: 951 - players.length,
      verifiedExact: decisions.filter((item) => item.status === "verified_exact").length,
      verifiedComposite: decisions.filter((item) => item.status === "verified_composite").length,
      ambiguous: decisions.filter((item) => item.status === "ambiguous").length,
      conflicting: decisions.filter((item) => item.status === "conflicting").length,
      insufficient: decisions.filter((item) => item.status === "insufficient_evidence").length,
      notFound: decisions.filter((item) => item.status === "not_found").length,
      photographs: accepted.length,
      subjectRejections,
      licenseRejections,
      downloadFailures,
      originalBytes,
      optimizedBytes,
    };
    await writeFile(join(OPS, "phase65b-identity-candidates.json"), JSON.stringify({ phase: "6.5b", policy, queried: players.length, truncatedDays: [...truncatedDays], candidates }, null, 2));
    await writeFile(join(OPS, "phase65b-identity-decisions.json"), JSON.stringify({ phase: "6.5b", counts, decisions }, null, 2));
    await writeFile(join(OPS, "phase65b-license-evidence.json"), JSON.stringify({ phase: "6.5b", checks: licenses.length, rejections: licenseRejections, subjectRejections, items: licenses, accepted }, null, 2));
    console.log(JSON.stringify({ ok: true, requests: ledger.requests, failed: ledger.failed, retries: ledger.retries, ...counts }));
  } finally {
    await primary.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
