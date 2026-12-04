/**
 * Recover oversized Phase 6.5B portraits from official Wikimedia thumbnails.
 * Then query a small set of previously unqueried players. No production writes.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { executeHttp } from "../src/lib/api-management/request-executor";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { optimizeBrandingImage, sha256 } from "../src/lib/media/optimize";
import { attributionText, decideReuseLicense, stripHtml } from "../src/lib/media/policy";
import { classifyPlayerPhotograph, decidePlayerIdentity, type PlayerCandidate, type PlayerCanonical } from "../src/lib/media/player-resolution";
import { namesCompatible } from "../src/lib/media/resolution";
import { assertApprovedImageUrl, assertRedirectTarget, assertSafeImageBytes, readBoundedBody } from "../src/lib/media/security";
import { MAX_RETRIEVAL_BYTES, assertOfficialThumbnail, mayRetryMediaFailure, parseCommonsImageInfo } from "../src/lib/media/thumbnail";
import { assertPhase65b1Approvals } from "./phase65b1/approvals";
import { countedPhaseRequest, loadPhaseLedger, savePhaseLedger, type PhaseLedger } from "./phase65b1/ledger";

const OPS = join(process.cwd(), "docs", "ops");
const CACHE = join(process.cwd(), ".tmp", "phase65b1");

type Binding = Record<string, { value?: string }>;
type LicenseItem = {
  entityId: string;
  qid: string | null;
  file: string;
  accepted: boolean;
  classification?: string;
  reason?: string | null;
};

async function attempt<T>(ledger: PhaseLedger, source: string, run: () => Promise<T>) {
  let call = await countedPhaseRequest(ledger, source, run);
  if (call.value == null && mayRetryMediaFailure(call.note ?? "")) {
    call.ledger.retries += 1;
    await savePhaseLedger(call.ledger);
    call = await countedPhaseRequest(call.ledger, source, run);
  }
  return call;
}

async function downloadThumb(ledger: PhaseLedger, rawUrl: string) {
  let current = assertApprovedImageUrl(rawUrl);
  for (let hop = 0; hop < 3; hop += 1) {
    const target = current;
    const call = await attempt(ledger, hop === 0 ? "commons-thumbnail" : "commons-thumbnail-redirect", async () => {
      const response = await fetch(target, {
        redirect: "manual",
        headers: { "User-Agent": "FootballHub/0.1 (phase65b1 thumbnails)" },
        signal: AbortSignal.timeout(30_000),
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) throw new Error("unsafe_redirect");
        return { redirect: assertRedirectTarget(location, target).toString() };
      }
      if (!response.ok) throw new Error(`http_${response.status}`);
      const declared = response.headers.get("content-length");
      const contentLength = declared == null ? null : Number(declared);
      if (contentLength !== null && contentLength > MAX_RETRIEVAL_BYTES) throw new Error("oversized_or_empty");
      const bytes = await readBoundedBody(response.body, MAX_RETRIEVAL_BYTES);
      assertSafeImageBytes(bytes, { maxBytes: MAX_RETRIEVAL_BYTES });
      return { bytes };
    });
    ledger = call.ledger;
    if (!call.value) return { ledger, bytes: null as Buffer | null };
    if ("redirect" in call.value && typeof call.value.redirect === "string") {
      current = new URL(call.value.redirect);
      continue;
    }
    return { ledger, bytes: call.value.bytes };
  }
  return { ledger, bytes: null as Buffer | null };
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

function qidOf(value: string | undefined) {
  return value?.match(/Q\d+$/)?.[0] ?? null;
}

type PortraitTarget = { entityId: string; qid: string | null; name: string; file: string };
type PortraitStats = {
  subjectRejections: number;
  licenseRejections: number;
  downloadFailures: number;
  thumbnailBytes: number;
  optimizedBytes: number;
};

async function ingestPortraits(input: {
  ledger: PhaseLedger;
  targets: PortraitTarget[];
  thumbEvidence: Array<Record<string, unknown>>;
  accepted: Array<Record<string, unknown>>;
  stats: PortraitStats;
  recoveredFromOversizedOriginal: boolean;
}) {
  let ledger = input.ledger;
  for (let offset = 0; offset < input.targets.length && ledger.requests < 100 && input.accepted.length < 30; offset += 8) {
    const slice = input.targets.slice(offset, offset + 8);
    const infoCall = await attempt(ledger, "commons-thumbnail-metadata", async () => {
      const response = await executeHttp({
        providerCode: "wikimedia_commons",
        path: "w/api.php",
        query: {
          action: "query",
          format: "json",
          prop: "imageinfo",
          iiprop: "url|size|sha1|mime|extmetadata",
          iiurlwidth: "512",
          iiurlheight: "512",
          titles: slice.map((item) => item.file.replace(/ /g, "_")).join("|"),
        },
      });
      return response.json as { query?: { pages?: Record<string, { title?: string; imageinfo?: Array<Record<string, unknown>> }> } };
    });
    ledger = infoCall.ledger;
    const pages = Object.values(infoCall.value?.query?.pages ?? {});
    for (const item of slice) {
      if (input.accepted.length >= 30 || ledger.requests >= 100) break;
      const wanted = item.file.replace(/_/g, " ").toLowerCase();
      const page = pages.find((entry) => (entry.title ?? "").replace(/_/g, " ").toLowerCase() === wanted);
      const parsed = parseCommonsImageInfo(page ?? null);
      if (!parsed?.thumbUrl) {
        input.stats.downloadFailures += 1;
        input.thumbEvidence.push({ entityId: item.entityId, file: item.file, thumbUrl: null, reason: "missing_thumbnail" });
        continue;
      }
      let thumb: URL;
      try {
        thumb = assertOfficialThumbnail(parsed.fileTitle, parsed.thumbUrl);
      } catch (error) {
        input.stats.downloadFailures += 1;
        input.thumbEvidence.push({
          entityId: item.entityId,
          file: item.file,
          thumbHost: (() => { try { return new URL(parsed.thumbUrl ?? "").hostname; } catch { return null; } })(),
          reason: error instanceof Error ? error.message : "thumbnail_rejected",
        });
        continue;
      }
      const freshLicense = decideReuseLicense({ shortName: parsed.licenseShortName, licenseUrl: parsed.licenseUrl, author: parsed.author });
      const description = stripHtml(parsed.description);
      const classification = classifyPlayerPhotograph({ title: `${parsed.fileTitle} ${stripHtml(parsed.objectName) ?? ""}`, description, playerName: item.name });
      if (classification !== "individual_portrait") {
        input.stats.subjectRejections += 1;
        input.thumbEvidence.push({ entityId: item.entityId, file: parsed.fileTitle, reason: classification });
        continue;
      }
      if (!freshLicense.accepted) {
        input.stats.licenseRejections += 1;
        input.thumbEvidence.push({ entityId: item.entityId, file: parsed.fileTitle, reason: freshLicense.reason });
        continue;
      }
      const download = await downloadThumb(ledger, thumb.toString());
      ledger = download.ledger;
      if (!download.bytes) {
        input.stats.downloadFailures += 1;
        input.thumbEvidence.push({ entityId: item.entityId, file: parsed.fileTitle, thumbUrl: thumb.toString(), reason: "thumbnail_retrieval_failed" });
        continue;
      }
      const image = await optimizeBrandingImage({ bytes: download.bytes, modificationAllowed: freshLicense.modificationAllowed });
      if ((image.width ?? 0) > 512 || (image.height ?? 0) > 512) throw new Error("optimized_edge_exceeded");
      await mkdir(CACHE, { recursive: true });
      await writeFile(join(CACHE, `${image.optimizedHash}.webp`), image.bytes);
      input.stats.thumbnailBytes += download.bytes.length;
      input.stats.optimizedBytes += image.bytes.length;
      const author = stripHtml(parsed.author);
      const record = {
        entityId: item.entityId,
        qid: item.qid,
        name: item.name,
        filePage: `https://commons.wikimedia.org/wiki/${encodeURIComponent(parsed.fileTitle)}`,
        originalUrl: parsed.originalUrl,
        originalWidth: parsed.originalWidth,
        originalHeight: parsed.originalHeight,
        originalBytes: parsed.originalBytes,
        providerSha1: parsed.providerSha1,
        originalSha256: null,
        thumbUrl: thumb.toString(),
        thumbWidth: parsed.thumbWidth,
        thumbHeight: parsed.thumbHeight,
        thumbnailBytes: download.bytes.length,
        thumbnailSha256: sha256(download.bytes),
        sourceUrl: thumb.toString(),
        sourceFileId: parsed.fileTitle,
        author,
        license: freshLicense.license,
        licenseUrl: freshLicense.licenseUrl,
        attribution: attributionText({ author, license: freshLicense.license, licenseUrl: freshLicense.licenseUrl }),
        trademarkNotice: freshLicense.trademarkNotice,
        modification: "wikimedia_thumbnail_within_512_then_webp",
        optimizedHash: image.optimizedHash,
        mimeType: image.mimeType,
        width: image.width,
        height: image.height,
        byteSize: image.bytes.length,
        subjectEvidence: { title: parsed.fileTitle, description },
        recoveredFromOversizedOriginal: input.recoveredFromOversizedOriginal,
      };
      input.accepted.push(record);
      input.thumbEvidence.push({
        entityId: item.entityId,
        file: parsed.fileTitle,
        thumbHost: thumb.hostname,
        thumbnailSha256: record.thumbnailSha256,
        providerSha1: parsed.providerSha1,
        originalSha256: null,
      });
    }
  }
  return ledger;
}

async function main() {
  assertPhase65b1Approvals();
  const capacity = JSON.parse(await readFile(join(OPS, "phase65b1-capacity-evidence.json"), "utf8")) as { productionAllowed?: boolean };
  if (capacity.productionAllowed !== true) throw new Error("capacity gate is closed");
  const licenseFile = JSON.parse(await readFile(join(OPS, "phase65b-license-evidence.json"), "utf8")) as {
    items: LicenseItem[];
    accepted: Array<{ entityId: string }>;
  };
  const decisions = JSON.parse(await readFile(join(OPS, "phase65b-identity-decisions.json"), "utf8")) as {
    decisions: Array<{ entityId: string; name: string; status: string; proposedQid: string | null }>;
  };
  const stored = new Set(licenseFile.accepted.map((item) => item.entityId));
  const recoverable = licenseFile.items.filter((item) => item.accepted && item.classification === "individual_portrait" && !stored.has(item.entityId));
  const rejectedSubjects = licenseFile.items.filter((item) => item.reason === "subject_unresolved").map((item) => item.file);
  let ledger = await loadPhaseLedger();
  const priorLicense = JSON.parse(await readFile(join(OPS, "phase65b1-license-evidence.json"), "utf8").catch(() => "null")) as { accepted?: Array<Record<string, unknown>> } | null;
  const priorThumbs = JSON.parse(await readFile(join(OPS, "phase65b1-thumbnail-evidence.json"), "utf8").catch(() => "null")) as { items?: Array<Record<string, unknown>> } | null;
  const accepted: Array<Record<string, unknown>> = Array.isArray(priorLicense?.accepted) ? [...priorLicense.accepted] : [];
  const permanentReasons = new Set(["subject_unresolved", "not_an_individual_portrait", "license_url_missing", "restricted_or_unlicensed", "unknown_license", "missing_image"]);
  const skippedEntities = new Set<string>([
    ...accepted.map((item) => String(item.entityId ?? "")),
    ...(priorThumbs?.items ?? []).flatMap((item) => permanentReasons.has(String(item.reason ?? "")) ? [String(item.entityId ?? "")] : []),
  ]);
  const thumbEvidence: Array<Record<string, unknown>> = (priorThumbs?.items ?? []).filter((item) => skippedEntities.has(String(item.entityId ?? "")) || item.thumbnailSha256);
  const stats: PortraitStats = { subjectRejections: 0, licenseRejections: 0, downloadFailures: 0, thumbnailBytes: 0, optimizedBytes: 0 };
  const priorIdentity = JSON.parse(await readFile(join(OPS, "phase65b1-identity-decisions.json"), "utf8").catch(() => "null")) as {
    decisions?: Array<Record<string, unknown>>;
  } | null;
  const priorDecisions = Array.isArray(priorIdentity?.decisions) ? priorIdentity.decisions : [];

  ledger = await ingestPortraits({
    ledger,
    targets: recoverable.flatMap((item) => skippedEntities.has(item.entityId) ? [] : [{
      entityId: item.entityId,
      qid: item.qid,
      name: decisions.decisions.find((decision) => decision.entityId === item.entityId)?.name ?? "",
      file: item.file,
    }]),
    thumbEvidence,
    accepted,
    stats,
    recoveredFromOversizedOriginal: true,
  });
  const oversizedRecovered = accepted.filter((item) => item.recoveredFromOversizedOriginal === true).length;

  const extraDecisions: Array<Record<string, unknown> & { entityId: string; status: string; proposedQid: string | null; name?: string }> = [];
  const queriedBefore = new Set([
    ...decisions.decisions.map((decision) => decision.entityId),
    ...priorDecisions.map((decision) => String(decision.entityId ?? "")),
  ]);
  while (ledger.requests <= 70 && accepted.length < 30) {
    const properties = JSON.parse(await readFile(join(OPS, "phase65b-wikidata-property-evidence.json"), "utf8")) as {
      humanClass?: { qid?: string | null };
      playerClass?: { qid?: string | null };
    };
    const humanQid = properties.humanClass?.qid;
    const playerQid = properties.playerClass?.qid;
    const featured = JSON.parse(await readFile(join(OPS, "phase63c4c-player-completeness.json"), "utf8")) as { featuredClubCoverage: Array<{ slug: string }> };
    const featuredSlugs = featured.featuredClubCoverage.slice(0, 30).map((row) => row.slug);
    const { primary } = openPrimaryAndTestTargets();
    try {
      const rows = humanQid && playerQid ? await primary.sql<Array<Record<string, unknown>>>`
        select p.entity_id::text as entity_id, p.full_name, p.display_name, p.date_of_birth::text as dob, p.place_of_birth,
          coalesce((select json_agg(distinct c.iso2) from core.player_nationalities n join core.countries c on c.id = n.country_id where n.player_id = p.id), '[]'::json) as nationalities,
          coalesce((select json_agg(json_build_object('clubName', t.name, 'startDate', m.start_date::text)) from core.player_season_memberships m join core.teams t on t.id = m.team_id where m.player_id = p.id and m.start_date is not null), '[]'::json) as clubs
        from core.players p
        where p.date_of_birth is not null
          and not (p.entity_id = any(${[...queriedBefore]}::uuid[]))
          and exists (select 1 from core.player_season_memberships m join core.teams t on t.id = m.team_id where m.player_id = p.id and t.slug = any(${featuredSlugs}))
          and exists (select 1 from ingestion.external_entity_ids e where e.canonical_entity_id = p.entity_id and e.provider_code in ('football_data', 'api_football'))
        order by (exists (select 1 from core.player_nationalities n where n.player_id = p.id)) desc, p.full_name
        limit 8
      ` : [];
      if (rows.length === 0) break;
      const knownBefore = queriedBefore.size;
      for (const row of rows) queriedBefore.add(String(row.entity_id));
      if (queriedBefore.size === knownBefore) break;
      const players = rows.flatMap((row) => {
        const dob = String(row.dob ?? "").slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return [];
        const nationalities = Array.isArray(row.nationalities) ? row.nationalities as string[] : [];
        const clubs = Array.isArray(row.clubs) ? row.clubs as Array<{ clubName?: string; startDate?: string | null }> : [];
        return [{
          entityId: String(row.entity_id),
          name: String(row.full_name),
          displayName: row.display_name ? String(row.display_name) : null,
          dob,
          birthplace: row.place_of_birth ? String(row.place_of_birth) : null,
          nationalities: nationalities.filter((item) => typeof item === "string"),
          clubs: clubs.flatMap((item) => item.clubName ? [{ clubName: item.clubName, startDate: item.startDate ?? null }] : []),
        }];
      });
      const byQid = new Map<string, PlayerCandidate>();
      const days = [...new Set(players.map((player) => player.dob))];
      for (let offset = 0; offset < days.length && ledger.requests < 90; offset += 4) {
        const slice = days.slice(offset, offset + 4);
        const call = await attempt(ledger, "wikidata-player-birth-date", () => sparql(`
          SELECT DISTINCT ?item ?itemLabel ?dob ?precision ?countryCode ?birthLabel ?image ?officialName WHERE {
            VALUES ?day { ${slice.map((day) => JSON.stringify(day)).join(" ")} }
            ?item p:P569 ?dobStatement .
            ?dobStatement ps:P569 ?dob .
            ?dobStatement psv:P569 ?dobValue .
            ?dobValue wikibase:timePrecision ?precision .
            FILTER(?precision = 11)
            FILTER(STRSTARTS(STR(?dob), ?day))
            ?item wdt:P31 wd:${humanQid} .
            ?item wdt:P106 wd:${playerQid} .
            OPTIONAL { ?item wdt:P27 ?country . ?country wdt:P297 ?countryCode }
            OPTIONAL { ?item wdt:P19 ?birth . ?birth rdfs:label ?birthLabel . FILTER(LANG(?birthLabel) = "en") }
            OPTIONAL { ?item wdt:P18 ?image }
            OPTIONAL { ?item wdt:P1448 ?officialName . FILTER(LANG(?officialName) = "en") }
            SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
          } LIMIT 400
        `));
        ledger = call.ledger;
        for (const binding of call.value?.results?.bindings ?? []) {
          const qid = qidOf(binding.item?.value);
          const day = (binding.dob?.value ?? "").slice(0, 10);
          if (!qid || binding.precision?.value !== "11" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
          const existing = byQid.get(qid) ?? {
            qid, classes: ["human"], occupations: ["association football player"], dateOfBirth: day, birthPrecision: "day" as const,
            nationalityCodes: [], birthplace: null, teams: [], names: [], imageTitle: null, providerValues: [],
            evidenceUrls: [`https://www.wikidata.org/wiki/${qid}`], revision: null,
          };
          if (binding.itemLabel?.value && !existing.names.includes(binding.itemLabel.value)) existing.names.push(binding.itemLabel.value);
          if (binding.officialName?.value && !existing.names.includes(binding.officialName.value)) existing.names.push(binding.officialName.value);
          if (binding.countryCode?.value && !existing.nationalityCodes.includes(binding.countryCode.value)) existing.nationalityCodes.push(binding.countryCode.value);
          existing.birthplace ??= binding.birthLabel?.value ?? null;
          if (!existing.imageTitle && binding.image?.value) existing.imageTitle = decodeURIComponent(binding.image.value.split("/").pop() ?? "") || null;
          byQid.set(qid, existing);
        }
      }
      const relevant = [...byQid.values()].filter((candidate) => players.some((player) => player.dob === candidate.dateOfBirth && candidate.names.some((name) => namesCompatible(player.name, name))));
      if (relevant.length > 0 && ledger.requests < 95) {
        const teamCall = await attempt(ledger, "wikidata-player-teams", () => sparql(`
          SELECT ?item ?teamLabel WHERE {
            VALUES ?item { ${relevant.slice(0, 40).map((item) => `wd:${item.qid}`).join(" ")} }
            ?item wdt:P54 ?team .
            ?team rdfs:label ?teamLabel . FILTER(LANG(?teamLabel) = "en")
          } LIMIT 400
        `));
        ledger = teamCall.ledger;
        for (const binding of teamCall.value?.results?.bindings ?? []) {
          const candidate = byQid.get(qidOf(binding.item?.value) ?? "");
          if (candidate && binding.teamLabel?.value && !candidate.teams.includes(binding.teamLabel.value)) candidate.teams.push(binding.teamLabel.value);
        }
      }
      const batchDecisions: typeof extraDecisions = [];
      for (const player of players) {
        const canonical: PlayerCanonical = {
          entityId: player.entityId, name: player.name, aliases: player.displayName && player.displayName !== player.name ? [player.displayName] : [],
          dateOfBirth: player.dob, nationalityCodes: player.nationalities, birthplace: player.birthplace, clubHistory: player.clubs,
          existingWikidataId: null, providerIds: [],
        };
        const decision = decidePlayerIdentity({
          canonical,
          candidates: [...byQid.values()].filter((candidate) => candidate.dateOfBirth === player.dob),
          policy: { humanClasses: ["human"], footballOccupations: ["association football player"] },
        });
        const saved = { ...decision, name: player.name, dateOfBirth: player.dob };
        extraDecisions.push(saved);
        batchDecisions.push(saved);
        queriedBefore.add(player.entityId);
      }
      const photoTargets = batchDecisions.flatMap((decision) => {
        if (decision.status !== "verified_exact" && decision.status !== "verified_composite") return [];
        if (!decision.proposedQid || skippedEntities.has(decision.entityId) || accepted.some((item) => item.entityId === decision.entityId)) return [];
        const imageTitle = byQid.get(decision.proposedQid)?.imageTitle;
        if (!imageTitle) return [];
        const file = imageTitle.startsWith("File:") ? imageTitle : `File:${imageTitle.replace(/ /g, "_")}`;
        return [{ entityId: decision.entityId, qid: decision.proposedQid, name: String(decision.name ?? ""), file }];
      });
      if (photoTargets.length > 0 && ledger.requests < 100 && accepted.length < 30) {
        ledger = await ingestPortraits({
          ledger,
          targets: photoTargets,
          thumbEvidence,
          accepted,
          stats,
          recoveredFromOversizedOriginal: false,
        });
      }
      await writeFile(join(OPS, "phase65b1-identity-decisions.json"), JSON.stringify({
        phase: "6.5b.1",
        reusedVerifiedIdentities: recoverable.length,
        additionalQueried: priorDecisions.length + extraDecisions.length,
        decisions: [...priorDecisions, ...extraDecisions],
        checkpoint: true,
      }, null, 2));
      await writeFile(join(OPS, "phase65b1-license-evidence.json"), JSON.stringify({
        phase: "6.5b.1",
        checks: thumbEvidence.length,
        licenseRejections: stats.licenseRejections,
        subjectRejections: stats.subjectRejections,
        accepted,
        checkpoint: true,
      }, null, 2));
    } finally {
      await primary.end();
    }
  }

  const priorVerified = priorDecisions.flatMap((decision) => {
    const status = String(decision.status ?? "");
    const qid = typeof decision.proposedQid === "string" ? decision.proposedQid : null;
    if ((status !== "verified_exact" && status !== "verified_composite") || !qid) return [];
    if (skippedEntities.has(String(decision.entityId ?? "")) || accepted.some((item) => item.entityId === decision.entityId)) return [];
    return [{ entityId: String(decision.entityId), qid, name: String(decision.name ?? "") }];
  });
  if (priorVerified.length > 0 && ledger.requests < 95 && accepted.length < 30) {
    const imageCall = await attempt(ledger, "wikidata-player-image", () => sparql(`
      SELECT ?item ?image WHERE {
        VALUES ?item { ${priorVerified.map((item) => `wd:${item.qid}`).join(" ")} }
        OPTIONAL { ?item wdt:P18 ?image }
      }
    `));
    ledger = imageCall.ledger;
    const priorTargets = priorVerified.flatMap((player) => {
      const binding = (imageCall.value?.results?.bindings ?? []).find((row) => qidOf(row.item?.value) === player.qid && row.image?.value);
      if (!binding?.image?.value) {
        thumbEvidence.push({ entityId: player.entityId, qid: player.qid, reason: "missing_image" });
        return [];
      }
      const imageTitle = decodeURIComponent(binding.image.value.split("/").pop() ?? "");
      if (!imageTitle) return [];
      const file = imageTitle.startsWith("File:") ? imageTitle : `File:${imageTitle.replace(/ /g, "_")}`;
      return [{ ...player, file }];
    });
    if (priorTargets.length > 0) {
      ledger = await ingestPortraits({
        ledger,
        targets: priorTargets,
        thumbEvidence,
        accepted,
        stats,
        recoveredFromOversizedOriginal: false,
      });
    }
  }
  const mergedDecisions = [
    ...priorDecisions.filter((decision) => !extraDecisions.some((item) => item.entityId === decision.entityId)),
    ...extraDecisions,
  ];

  await writeFile(join(OPS, "phase65b1-thumbnail-evidence.json"), JSON.stringify({ phase: "6.5b.1", items: thumbEvidence, originalSha256UnavailableWhenThumbnailOnly: true }, null, 2));
  await writeFile(join(OPS, "phase65b1-recovery-candidates.json"), JSON.stringify({
    phase: "6.5b.1",
    oversizedCandidates: recoverable.length,
    previouslyRejectedSubjectsNotRetried: rejectedSubjects,
    oversizedRecovered,
    recovered: accepted.length,
  }, null, 2));
  await writeFile(join(OPS, "phase65b1-license-evidence.json"), JSON.stringify({
    phase: "6.5b.1",
    checks: thumbEvidence.length,
    licenseRejections: stats.licenseRejections,
    subjectRejections: stats.subjectRejections,
    accepted,
  }, null, 2));
  await writeFile(join(OPS, "phase65b1-identity-decisions.json"), JSON.stringify({
    phase: "6.5b.1",
    reusedVerifiedIdentities: recoverable.length,
    additionalQueried: mergedDecisions.length,
    verifiedExact: mergedDecisions.filter((item) => item.status === "verified_exact").length,
    verifiedComposite: mergedDecisions.filter((item) => item.status === "verified_composite").length,
    deferred: mergedDecisions.filter((item) => item.status !== "verified_exact" && item.status !== "verified_composite").length,
    decisions: mergedDecisions,
  }, null, 2));
  console.log(JSON.stringify({
    ok: true,
    requests: ledger.requests,
    failed: ledger.failed,
    retries: ledger.retries,
    oversizedCandidates: recoverable.length,
    oversizedRecovered,
    recovered: accepted.length,
    additionalQueried: mergedDecisions.length,
    thumbnailBytes: stats.thumbnailBytes,
    optimizedBytes: stats.optimizedBytes,
    subjectRejections: stats.subjectRejections,
    licenseRejections: stats.licenseRejections,
    downloadFailures: stats.downloadFailures,
  }));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
