/**
 * Bounded Wikimedia discovery. Does not write production football or media rows.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { executeHttp } from "../src/lib/api-management/request-executor";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { PHASE65A_LIMITS, reserveRequest, reserveRetry } from "../src/lib/media/budget";
import { optimizeBrandingImage } from "../src/lib/media/optimize";
import { attributionText, decideReuseLicense, stripHtml } from "../src/lib/media/policy";
import { assertApprovedImageUrl, assertRedirectTarget, assertSafeImageBytes } from "../src/lib/media/security";
import { assertPhase65aApprovals } from "./phase65a/approvals";
import { loadLedger, saveLedger, type PersistedLedger } from "./phase65a/ledger";

const OPS = join(process.cwd(), "docs", "ops");
const CACHE = join(process.cwd(), ".tmp", "phase65a");

type Candidate = {
  entityId: string;
  entityKind: "competition" | "club" | "national_team";
  slug: string;
  externalId: string | null;
  fifaCode: string | null;
  iso2: string | null;
  priority: number;
};

type SparqlBinding = Record<string, { value?: string }>;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function request(ledger: PersistedLedger, source: string, run: () => Promise<unknown>) {
  if (ledger.requests >= PHASE65A_LIMITS.requests) throw new Error("request_budget_exceeded");
  let next = { ...ledger, ...reserveRequest(ledger) };
  try {
    const value = await run();
    next.entries.push({ at: new Date().toISOString(), source, ok: true, note: "ok" });
    await saveLedger(next);
    await sleep(1100);
    return { ledger: next, value };
  } catch (error) {
    const message = error instanceof Error ? error.message : "request_failed";
    next = { ...next, failed: next.failed + 1 };
    const retry = { ...next, ...reserveRetry({ ...next, failed: next.failed - 1 }) };
    retry.entries.push({ at: new Date().toISOString(), source, ok: false, note: message.slice(0, 180) });
    await saveLedger(retry);
    await sleep(1100);
    try {
      const value = await run();
      retry.entries.push({ at: new Date().toISOString(), source, ok: true, note: "retry_ok" });
      await saveLedger(retry);
      return { ledger: retry, value };
    } catch (retryError) {
      const retryMessage = retryError instanceof Error ? retryError.message : "retry_failed";
      retry.entries.push({ at: new Date().toISOString(), source, ok: false, note: retryMessage.slice(0, 180) });
      await saveLedger(retry);
      return { ledger: retry, value: null };
    }
  }
}

async function sparql(query: string) {
  const response = await executeHttp({
    providerCode: "wikidata",
    path: "sparql",
    query: { query, format: "json" },
    timeoutMs: 45_000,
    maxBytes: 2_000_000,
  });
  return response.json as { results?: { bindings?: SparqlBinding[] } };
}

async function downloadApproved(rawUrl: string) {
  let current = assertApprovedImageUrl(rawUrl);
  for (let hop = 0; hop < 3; hop += 1) {
    const response = await fetch(current, {
      redirect: "manual",
      headers: { "User-Agent": "FootballHub/0.1 (phase65a media audit)" },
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

async function main() {
  assertPhase65aApprovals();
  const featured = JSON.parse(await readFile(join(OPS, "phase63c4c-player-completeness.json"), "utf8")) as {
    featuredClubCoverage: Array<{ slug: string }>;
  };
  const featuredSlugs = featured.featuredClubCoverage.slice(0, 30).map((row) => row.slug);
  const ledger = await loadLedger();
  const { primary } = openPrimaryAndTestTargets();
  try {
    const competitions = await primary.sql<Candidate[]>`
      select c.entity_id::text as "entityId", 'competition' as "entityKind", c.slug,
        e.external_id as "externalId", null::text as "fifaCode", co.iso2, 1 as priority
      from core.competitions c
      left join core.countries co on co.id = c.country_id
      left join ingestion.external_entity_ids e
        on e.canonical_entity_id = c.entity_id and e.provider_code = 'football_data' and e.entity_kind = 'competition'
      where c.is_archived = false
      order by c.slug
    `;
    const clubs = await primary.sql<Candidate[]>`
      select t.entity_id::text as "entityId", 'club' as "entityKind", t.slug,
        e.external_id as "externalId", null::text as "fifaCode", null::text as iso2,
        case when t.slug = any(${featuredSlugs}) then 0 else 1 end as priority
      from core.teams t
      left join ingestion.external_entity_ids e
        on e.canonical_entity_id = t.entity_id and e.provider_code = 'football_data' and e.entity_kind = 'club'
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
    const nationals = await primary.sql<Candidate[]>`
      select t.entity_id::text as "entityId", 'national_team' as "entityKind", t.slug,
        null::text as "externalId", p.fifa_code as "fifaCode", null::text as iso2,
        case
          when p.fifa_code in ('BRA','KSA') then 0
          when cf.code = 'UEFA' then 1
          else 2
        end as priority
      from core.teams t
      join core.national_team_profiles p on p.team_id = t.id
      left join core.confederations cf on cf.id = t.confederation_id
      where t.team_kind = 'national' and p.fifa_code is not null
      order by priority, p.fifa_code
      limit 66
    `;
    const candidates = [...competitions, ...clubs, ...nationals];
    async function propertyId(currentLedger: PersistedLedger, label: string) {
      const call = await request(currentLedger, `wikidata-label-${label}`, () => sparql(`
        SELECT ?property WHERE { ?property rdfs:label ${JSON.stringify(label)}@en . } LIMIT 2
      `));
      const ids = ((call.value as { results?: { bindings?: SparqlBinding[] } } | null)?.results?.bindings ?? [])
        .map((row) => row.property?.value?.split("/").pop() ?? "")
        .filter((id) => /^P\d+$/.test(id));
      return { ledger: call.ledger, id: ids.length === 1 ? ids[0] : null, matches: ids.length };
    }
    const teamLabel = await propertyId(ledger, "football-data.org team ID");
    const competitionLabel = await propertyId(teamLabel.ledger, "football-data.org competition ID");
    const fifaLabel = await propertyId(competitionLabel.ledger, "FIFA country code");
    let current = fifaLabel.ledger;
    async function valueHits(property: string | null, value: string, source: string) {
      if (!property) return { ledger: current, hits: 0 };
      const call = await request(current, source, () => sparql(`
        SELECT ?item WHERE { ?item wdt:${property} ${JSON.stringify(value)} . } LIMIT 3
      `));
      current = call.ledger;
      return {
        ledger: current,
        hits: ((call.value as { results?: { bindings?: SparqlBinding[] } } | null)?.results?.bindings ?? []).length,
      };
    }
    const teamValue = await valueHits(teamLabel.id, "57", "wikidata-team-value");
    const competitionValue = await valueHits(competitionLabel.id, "2021", "wikidata-competition-value");
    const fifaValue = await valueHits(fifaLabel.id, "BRA", "wikidata-fifa-value");
    current = fifaValue.ledger;
    const teamProperty = teamValue.hits === 1 ? teamLabel.id : null;
    const competitionProperty = competitionValue.hits === 1 ? competitionLabel.id : null;
    const fifaProperty = fifaValue.hits === 1 ? fifaLabel.id : null;
    const properties = [
      { label: "football-data.org team ID", id: teamLabel.id, labelMatches: teamLabel.matches, valueHits: teamValue.hits, verified: Boolean(teamProperty) },
      { label: "football-data.org competition ID", id: competitionLabel.id, labelMatches: competitionLabel.matches, valueHits: competitionValue.hits, verified: Boolean(competitionProperty) },
      { label: "FIFA country code", id: fifaLabel.id, labelMatches: fifaLabel.matches, valueHits: fifaValue.hits, verified: Boolean(fifaProperty) },
    ];

    const accepted: Array<Record<string, unknown>> = [];
    const deferred: Array<Record<string, unknown>> = [];
    const licenses: Array<Record<string, unknown>> = [];
    const validation: Array<Record<string, unknown>> = [];
    let originalBytes = 0;
    let optimizedBytes = 0;
    let optimizedCount = 0;

    function defer(candidate: Candidate, reason: string) {
      deferred.push({ entityId: candidate.entityId, entityKind: candidate.entityKind, slug: candidate.slug, reason });
    }

    for (const candidate of candidates) {
      if (candidate.entityKind !== "national_team" && !candidate.externalId) {
        defer(candidate, "no_verified_external_id");
      }
    }
    const identifiable = candidates.filter((candidate) => candidate.entityKind === "national_team" || candidate.externalId);
    const groups: Array<{ kind: Candidate["entityKind"]; property: string | null; rows: Candidate[] }> = [
      { kind: "club", property: teamProperty, rows: identifiable.filter((row) => row.entityKind === "club") },
      { kind: "competition", property: competitionProperty, rows: identifiable.filter((row) => row.entityKind === "competition") },
      { kind: "national_team", property: fifaProperty, rows: identifiable.filter((row) => row.entityKind === "national_team") },
    ];

    const pendingFiles: Array<{ candidate: Candidate; fileName: string }> = [];
    for (const group of groups) {
      if (!group.property) {
        for (const candidate of group.rows) defer(candidate, "identifier_property_unverified");
        continue;
      }
      for (let offset = 0; offset < group.rows.length; offset += 40) {
        const slice = group.rows.slice(offset, offset + 40);
        const values = slice.map((row) => `"${(row.entityKind === "national_team" ? row.fifaCode : row.externalId) ?? ""}"`).join(" ");
        const call = await request(current, `wikidata-${group.kind}`, () => sparql(`
          SELECT ?external ?item ?logo ?flag WHERE {
            VALUES ?external { ${values} }
            ?item wdt:${group.property} ?external .
            OPTIONAL { ?item wdt:P154 ?logo }
            OPTIONAL { ?item wdt:P41 ?flag }
          } LIMIT 80
        `));
        current = call.ledger;
        const bindings = (call.value as { results?: { bindings?: SparqlBinding[] } } | null)?.results?.bindings ?? [];
        const byExternal = new Map<string, SparqlBinding[]>();
        for (const binding of bindings) {
          const key = binding.external?.value ?? "";
          byExternal.set(key, [...(byExternal.get(key) ?? []), binding]);
        }
        for (const candidate of slice) {
          const key = (candidate.entityKind === "national_team" ? candidate.fifaCode : candidate.externalId) ?? "";
          const matches = byExternal.get(key) ?? [];
          const items = new Set(matches.map((match) => match.item?.value));
          if (items.size !== 1) {
            defer(candidate, items.size === 0 ? "identifier_not_found" : "ambiguous_identity");
            continue;
          }
          const logo = matches.find((match) => match.logo?.value)?.logo?.value ?? null;
          const flag = matches.find((match) => match.flag?.value)?.flag?.value ?? null;
          if (!logo) {
            defer(candidate, flag ? "flag_is_not_an_emblem" : "logo_not_present");
            continue;
          }
          const fileName = decodeURIComponent(logo.split("/").pop() ?? "").replace(/_/g, " ");
          if (!fileName) defer(candidate, "logo_not_present");
          else pendingFiles.push({ candidate, fileName });
        }
      }
    }

    for (let offset = 0; offset < pendingFiles.length; offset += 20) {
      const slice = pendingFiles.slice(offset, offset + 20);
      const infoCall = await request(current, "commons-imageinfo", async () => {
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
        return response.json;
      });
      current = infoCall.ledger;
      const pages = Object.values((infoCall.value as { query?: { pages?: Record<string, { title?: string; imageinfo?: Array<Record<string, unknown>> }> } } | null)?.query?.pages ?? {});
      for (const item of slice) {
        const page = pages.find((entry) => (entry.title ?? "").replace(/_/g, " ").toLowerCase() === `file:${item.fileName}`.toLowerCase());
        const info = page?.imageinfo?.[0];
        const metadata = (info?.extmetadata ?? {}) as Record<string, { value?: string }>;
        const decision = decideReuseLicense({
          shortName: metadata.LicenseShortName?.value ?? null,
          licenseUrl: metadata.LicenseUrl?.value ?? null,
          author: metadata.Artist?.value ?? null,
        });
        licenses.push({
          entityId: item.candidate.entityId,
          file: page?.title ?? item.fileName,
          shortName: metadata.LicenseShortName?.value ?? null,
          accepted: decision.accepted,
          reason: decision.accepted ? null : decision.reason,
        });
        if (!decision.accepted) {
          defer(item.candidate, decision.reason);
          continue;
        }
        const url = typeof info?.url === "string" ? info.url : null;
        if (!url) {
          defer(item.candidate, "file_url_missing");
          continue;
        }
        if (current.requests >= PHASE65A_LIMITS.requests) {
          defer(item.candidate, "request_budget_exhausted");
          continue;
        }
        const download = await request(current, "commons-file", () => downloadApproved(url));
        current = download.ledger;
        if (!Buffer.isBuffer(download.value)) {
          defer(item.candidate, "retrieval_failed");
          validation.push({ entityId: item.candidate.entityId, ok: false, reason: "retrieval_failed" });
          continue;
        }
        try {
          const image = await optimizeBrandingImage({ bytes: download.value, modificationAllowed: decision.modificationAllowed });
          const author = stripHtml(metadata.Artist?.value ?? null);
          await mkdir(CACHE, { recursive: true });
          await writeFile(join(CACHE, `${image.optimizedHash}.${image.extension}`), image.bytes);
          originalBytes += download.value.length;
          optimizedBytes += image.bytes.length;
          optimizedCount += 1;
          accepted.push({
            entityId: item.candidate.entityId,
            entityKind: item.candidate.entityKind,
            slug: item.candidate.slug,
            iso2: item.candidate.iso2,
            filePage: `https://commons.wikimedia.org/wiki/${encodeURIComponent(page?.title ?? `File:${item.fileName}`)}`,
            sourceUrl: url,
            sourceFileId: page?.title ?? `File:${item.fileName}`,
            author,
            license: decision.license,
            licenseUrl: decision.licenseUrl,
            attribution: attributionText({ author, license: decision.license, licenseUrl: decision.licenseUrl }),
            trademarkNotice: decision.trademarkNotice,
            modification: image.modified ? "resized_inside_512_webp" : "unmodified_original",
            originalHash: image.originalHash,
            optimizedHash: image.optimizedHash,
            mimeType: image.mimeType,
            extension: image.extension,
            width: image.width,
            height: image.height,
            byteSize: image.bytes.length,
            originalBytes: download.value.length,
          });
          validation.push({ entityId: item.candidate.entityId, ok: true, signature: "verified", svg: image.mimeType === "image/webp" && download.value.subarray(0, 5).toString("utf8").includes("<svg") });
        } catch (error) {
          const reason = error instanceof Error ? error.message : "optimization_failed";
          defer(item.candidate, reason);
          validation.push({ entityId: item.candidate.entityId, ok: false, reason });
        }
      }
    }

    await writeFile(join(OPS, "phase65a-candidate-inventory.json"), JSON.stringify({
      examined: { competitions: competitions.length, clubs: clubs.length, nationalTeams: nationals.length },
      accepted: accepted.length,
      deferred: deferred.length,
      candidates: accepted,
      deferredCandidates: deferred,
    }, null, 2));
    await writeFile(join(OPS, "phase65a-license-evidence.json"), JSON.stringify({ items: licenses }, null, 2));
    await writeFile(join(OPS, "phase65a-image-validation.json"), JSON.stringify({ items: validation }, null, 2));
    await writeFile(join(OPS, "phase65a-optimization-metrics.json"), JSON.stringify({
      optimizedCount,
      originalBytes,
      optimizedBytes,
      averageOriginalBytes: optimizedCount ? Math.round(originalBytes / optimizedCount) : null,
      averageOptimizedBytes: optimizedCount ? Math.round(optimizedBytes / optimizedCount) : null,
      bytesSaved: originalBytes - optimizedBytes,
    }, null, 2));
    await writeFile(join(OPS, "phase65a-identity-evidence.json"), JSON.stringify({
      properties,
      teamProperty,
      competitionProperty,
      fifaProperty,
      nameOnlyMatches: 0,
      ambiguous: deferred.filter((row) => row.reason === "ambiguous_identity").length,
    }, null, 2));
    console.log(JSON.stringify({
      requests: current.requests,
      failed: current.failed,
      retries: current.retries,
      accepted: accepted.length,
      deferred: deferred.length,
      properties,
    }));
  } finally {
    await primary.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
