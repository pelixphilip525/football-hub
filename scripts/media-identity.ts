/**
 * Continue player identity checks for people who have never been queried.
 * Uses the existing 6.5B rules. Name-only matches are not accepted.
 * Production mapping writes use the media-collection gates.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { executeHttp } from "../src/lib/api-management/request-executor";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { decidePlayerIdentity, planPlayerMapping, type PlayerCandidate, type PlayerCanonical } from "../src/lib/media/player-resolution";
import { namesCompatible } from "../src/lib/media/resolution";
import { readCollectGates } from "./media-live";

const OPS = join(process.cwd(), "docs", "ops");
const STATE = join(process.cwd(), ".tmp", "media-identity");
const FILE = join(OPS, "media-identity-decisions.json");

type Binding = Record<string, { value?: string } | undefined>;
type Decision = ReturnType<typeof decidePlayerIdentity> & { name: string; dateOfBirth: string; imageTitle: string | null };
type State = { version: 1; queried: string[]; decisions: Decision[] };

function arg(name: string) {
  const hit = process.argv.find((item) => item.startsWith(`--${name}=`));
  return hit?.slice(name.length + 3);
}

async function readJson<T>(path: string, fallback: T) {
  return JSON.parse(await readFile(path, "utf8").catch(() => "null")) as T ?? fallback;
}

async function sparql(query: string) {
  let last = "Request timed out";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await executeHttp({
        providerCode: "wikidata",
        path: "sparql",
        query: { query, format: "json" },
        timeoutMs: 60_000,
        maxBytes: 2_000_000,
      });
      return response.json as { results?: { bindings?: Binding[] } };
    } catch (error) {
      last = error instanceof Error ? error.message : last;
    }
  }
  throw new Error(last);
}

function qidOf(value: string | undefined) {
  return value?.match(/Q\d+$/)?.[0] ?? null;
}

async function previouslyQueried() {
  const first = await readJson<{ decisions?: Array<{ entityId?: string }> }>(join(OPS, "phase65b-identity-decisions.json"), {});
  const second = await readJson<{ decisions?: Array<{ entityId?: string }> }>(join(OPS, "phase65b1-identity-decisions.json"), {});
  const current = await readJson<State | null>(FILE, null);
  return new Set([
    ...(first.decisions ?? []).map((row) => String(row.entityId ?? "")),
    ...(second.decisions ?? []).map((row) => String(row.entityId ?? "")),
    ...(current?.queried ?? []),
  ].filter(Boolean));
}

async function insertVerified(sql: Awaited<ReturnType<typeof openPrimaryAndTestTargets>>["primary"]["sql"], decisions: Decision[]) {
  const gates = await readCollectGates();
  if (!gates.ok) return { inserted: 0, blocked: gates.blockers };
  const existing = await sql<Array<{ providerCode: string; entityKind: string; externalId: string; canonicalEntityId: string }>>`
    select provider_code as "providerCode", entity_kind as "entityKind", external_id as "externalId", canonical_entity_id::text as "canonicalEntityId"
    from ingestion.external_entity_ids where provider_code = 'wikidata' and entity_kind = 'player'
  `;
  let inserted = 0;
  for (const decision of decisions) {
    const plan = planPlayerMapping({ decision, existing });
    if (plan.action !== "insert" || !decision.proposedQid) continue;
    const evidenceHash = createHash("sha256").update(`${decision.entityId}:${decision.proposedQid}:${decision.method}`).digest("hex");
    await sql.begin(async (tx) => {
      await tx`
        insert into ingestion.external_entity_ids (provider_code, entity_kind, external_id, canonical_entity_id, confidence)
        values ('wikidata', 'player', ${decision.proposedQid}, ${decision.entityId}::uuid, 'verified')
      `;
      await tx`
        insert into ingestion.source_provenance (canonical_entity_id, record_kind, record_id, provider_code, fetched_at, content_hash, payload)
        values (${decision.entityId}::uuid, 'wikidata_player_mapping', ${decision.entityId}, 'wikidata', now(), ${evidenceHash},
          ${tx.json({ qid: decision.proposedQid, method: decision.method, explanation: decision.explanation, resolution: "6.5b.1" })})
      `;
    });
    existing.push({ providerCode: "wikidata", entityKind: "player", externalId: decision.proposedQid, canonicalEntityId: decision.entityId });
    inserted += 1;
  }
  return { inserted, blocked: [] as string[] };
}

async function main() {
  const limit = Number(arg("limit") ?? 16);
  const apply = process.argv.includes("--apply");
  if (apply && !process.argv.includes("--refresh")) {
    const gates = await readCollectGates();
    const saved = await readJson<State>(FILE, { version: 1, queried: [], decisions: [] });
    if (!gates.ok) {
      console.log(JSON.stringify({ ok: false, blockers: gates.blockers }));
      process.exit(2);
    }
    let inserted = 0;
    let lastError = "database connection failed";
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const { primary } = openPrimaryAndTestTargets();
      try {
        const result = await insertVerified(primary.sql, saved.decisions);
        inserted += result.inserted;
        lastError = "";
        break;
      } catch (error) {
        lastError = error instanceof Error ? error.message : lastError;
        if (!/ECONNRESET|ETIMEDOUT|CONNECT_TIMEOUT|Connection terminated/i.test(lastError)) break;
      } finally {
        await primary.end().catch(() => undefined);
      }
    }
    if (lastError) {
      console.error(lastError);
      process.exit(1);
    }
    console.log(JSON.stringify({ ok: true, inserted, verified: saved.decisions.filter((item) => item.status === "verified_exact" || item.status === "verified_composite").length }));
    return;
  }
  const properties = await readJson<{ humanClass?: { qid?: string }; playerClass?: { qid?: string } }>(join(OPS, "phase65b-wikidata-property-evidence.json"), {});
  const humanQid = properties.humanClass?.qid;
  const playerQid = properties.playerClass?.qid;
  if (!humanQid || !playerQid || !/^Q\d+$/.test(humanQid) || !/^Q\d+$/.test(playerQid)) {
    throw new Error("wikidata class evidence is missing");
  }
  const featured = await readJson<{ featuredClubCoverage?: Array<{ slug: string }> }>(join(OPS, "phase63c4c-player-completeness.json"), {});
  const slugs = (featured.featuredClubCoverage ?? []).slice(0, 30).map((row) => row.slug).filter(Boolean);
  const skip = [...await previouslyQueried()];
  const state = await readJson<State>(FILE, { version: 1, queried: [], decisions: [] });
  const { primary } = openPrimaryAndTestTargets();
  try {
    const rows = await primary.sql<Array<Record<string, unknown>>>`
      select p.entity_id::text as entity_id, p.full_name, p.display_name, p.date_of_birth::text as dob, p.place_of_birth,
        coalesce((select json_agg(distinct c.iso2) from core.player_nationalities n join core.countries c on c.id = n.country_id where n.player_id = p.id), '[]'::json) as nationalities,
        coalesce((select json_agg(json_build_object('clubName', t.name, 'startDate', m.start_date::text)) from core.player_season_memberships m join core.teams t on t.id = m.team_id where m.player_id = p.id and m.start_date is not null), '[]'::json) as clubs
      from core.players p
      where p.date_of_birth is not null
        and not (p.entity_id = any(${skip}::uuid[]))
        and exists (select 1 from core.player_season_memberships m join core.teams t on t.id = m.team_id where m.player_id = p.id and t.slug = any(${slugs}))
        and exists (select 1 from ingestion.external_entity_ids e where e.canonical_entity_id = p.entity_id and e.provider_code in ('football_data', 'api_football'))
      order by (exists (select 1 from core.player_nationalities n where n.player_id = p.id)) desc, p.full_name
      limit ${limit}
    `;
    const players = rows.flatMap((row) => {
      const dob = String(row.dob ?? "").slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return [];
      const nationalities = Array.isArray(row.nationalities) ? row.nationalities.filter((item): item is string => typeof item === "string") : [];
      const clubs = Array.isArray(row.clubs) ? row.clubs as Array<{ clubName?: string; startDate?: string | null }> : [];
      return [{
        entityId: String(row.entity_id),
        name: String(row.full_name),
        displayName: row.display_name ? String(row.display_name) : null,
        dob,
        birthplace: row.place_of_birth ? String(row.place_of_birth) : null,
        nationalities,
        clubs: clubs.flatMap((item) => item.clubName ? [{ clubName: item.clubName, startDate: item.startDate ?? null }] : []),
      }];
    });
    const byQid = new Map<string, PlayerCandidate>();
    const days = [...new Set(players.map((player) => player.dob))];
    const failedDays = new Set<string>();
    let requests = 0;
    for (const day of days) {
      let result: { results?: { bindings?: Binding[] } };
      try {
        result = await sparql(`
          SELECT DISTINCT ?item ?itemLabel ?dob ?precision ?countryCode ?birthLabel ?image ?officialName WHERE {
            ?item p:P569 ?dobStatement .
            ?dobStatement ps:P569 ?dob .
            ?dobStatement psv:P569 ?dobValue .
            ?dobValue wikibase:timePrecision ?precision .
            FILTER(?precision = 11)
            FILTER(STRSTARTS(STR(?dob), ${JSON.stringify(day)}))
            ?item wdt:P31 wd:${humanQid} .
            ?item wdt:P106 wd:${playerQid} .
            OPTIONAL { ?item wdt:P27 ?country . ?country wdt:P297 ?countryCode }
            OPTIONAL { ?item wdt:P19 ?birth . ?birth rdfs:label ?birthLabel . FILTER(LANG(?birthLabel) = "en") }
            OPTIONAL { ?item wdt:P18 ?image }
            OPTIONAL { ?item wdt:P1448 ?officialName . FILTER(LANG(?officialName) = "en") }
            SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
          } LIMIT 200
        `);
      } catch {
        failedDays.add(day);
        requests += 2;
        continue;
      }
      requests += 1;
      for (const binding of result.results?.bindings ?? []) {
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
    if (relevant.length > 0) {
      const teamCall = await sparql(`
        SELECT ?item ?teamLabel WHERE {
          VALUES ?item { ${relevant.slice(0, 40).map((item) => `wd:${item.qid}`).join(" ")} }
          ?item wdt:P54 ?team .
          ?team rdfs:label ?teamLabel . FILTER(LANG(?teamLabel) = "en")
        } LIMIT 400
      `);
      requests += 1;
      for (const binding of teamCall.results?.bindings ?? []) {
        const candidate = byQid.get(qidOf(binding.item?.value) ?? "");
        if (candidate && binding.teamLabel?.value && !candidate.teams.includes(binding.teamLabel.value)) candidate.teams.push(binding.teamLabel.value);
      }
    }
    const decisions: Decision[] = players.filter((player) => !failedDays.has(player.dob)).map((player) => {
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
      const verified = decision.status === "verified_exact" || decision.status === "verified_composite";
      return { ...decision, name: player.name, dateOfBirth: player.dob, imageTitle: verified ? byQid.get(decision.proposedQid ?? "")?.imageTitle ?? null : null };
    });
    const next: State = {
      version: 1,
      queried: [...new Set([...state.queried, ...decisions.map((decision) => decision.entityId)])],
      decisions: [...state.decisions.filter((decision) => !decisions.some((item) => item.entityId === decision.entityId)), ...decisions],
    };
    await mkdir(STATE, { recursive: true });
    await writeFile(FILE, JSON.stringify(next, null, 2));
    await writeFile(join(STATE, "decisions.json"), JSON.stringify(next, null, 2));
    const write = apply ? await insertVerified(primary.sql, decisions) : { inserted: 0, blocked: [] as string[] };
    if (write.blocked.length > 0) {
      console.log(JSON.stringify({ ok: false, blockers: write.blocked, queried: decisions.length }));
      process.exit(2);
    }
    const inserted = write.inserted;
    const verified = decisions.filter((item) => item.status === "verified_exact" || item.status === "verified_composite");
    console.log(JSON.stringify({
      ok: true,
      queried: decisions.length,
      requests,
      verified: verified.length,
      verifiedWithImage: verified.filter((item) => item.imageTitle).length,
      insufficient: decisions.filter((item) => item.status === "insufficient_evidence").length,
      notFound: decisions.filter((item) => item.status === "not_found").length,
      timedOut: players.filter((player) => failedDays.has(player.dob)).length,
      ambiguous: decisions.filter((item) => item.status === "ambiguous").length,
      conflicting: decisions.filter((item) => item.status === "conflicting").length,
      inserted,
    }));
  } finally {
    await primary.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "identity lookup failed");
  process.exit(1);
});
