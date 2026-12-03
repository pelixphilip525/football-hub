/**
 * Bounded club-competition source discovery.
 * Reads retained evidence first. Does not write production football rows.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseOpenFootballText } from "../src/lib/football/openfootball-text";
import { summarizeFixtures } from "../src/lib/football/tournament-parse-summary";
import { assertPhase64d3aApproval, assertPhase64d3aNotAuthorized } from "./phase64d3a/approvals";
import { MAX_DISCOVERY, MAX_EXTERNAL, MAX_RETAINED_FIXTURES, MAX_RETRIEVAL } from "./phase64d3a/scope";

const OPS = join(process.cwd(), "docs", "ops");
const CACHE = join(process.cwd(), ".tmp", "phase64d3a");

type Ledger = { discovery: number; retrieval: number; failed: number; retries: number; quotaBlocked: number };

const ledger: Ledger = { discovery: 0, retrieval: 0, failed: 0, retries: 0, quotaBlocked: 0 };
const requests: Array<{ url: string; kind: string; status: number | null }> = [];

function spent() {
  return ledger.discovery + ledger.retrieval + ledger.failed + ledger.retries + ledger.quotaBlocked;
}

async function request(url: string, kind: "discovery" | "retrieval") {
  if (spent() >= MAX_EXTERNAL) return null;
  if (kind === "discovery" && ledger.discovery >= MAX_DISCOVERY) return null;
  if (kind === "retrieval" && ledger.retrieval >= MAX_RETRIEVAL) return null;
  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": "football-hub-phase64d3a",
      },
    });
  } catch {
    ledger.failed += 1;
    requests.push({ url, kind, status: null });
    return null;
  }
  requests.push({ url, kind, status: response.status });
  if (response.status === 403 || response.status === 429) {
    ledger.quotaBlocked += 1;
    return null;
  }
  if (!response.ok) {
    ledger.failed += 1;
    return { status: response.status, body: null as Buffer | null };
  }
  ledger[kind] += 1;
  const body = Buffer.from(await response.arrayBuffer());
  return { status: response.status, body };
}

function sha256(body: Buffer) {
  return createHash("sha256").update(body).digest("hex");
}

type Dataset = {
  competition: string;
  repository: string;
  revision: string | null;
  licensePath: string | null;
  licenseSha256: string | null;
  licensePermitsCommercialUse: boolean;
  licensePermitsRedistribution: boolean;
  attributionRequired: boolean | null;
  sourceUrl: string | null;
  path: string | null;
  sha256: string | null;
  byteSize: number | null;
  retrievedAt: string | null;
  fixtures: number | null;
  participants: number | null;
  regulationScores: number | null;
  extraTimeScores: number | null;
  shootouts: number | null;
  ambiguousOrDeferred: number | null;
  classification: "verified_complete" | "verified_partial" | "restricted" | "unavailable" | "blocked";
  note: string;
};

function classifyLicense(text: string) {
  const cc0 = /CC0|creative commons zero|public domain/i.test(text);
  return {
    commercial: cc0,
    redistribution: cc0,
    attributionRequired: cc0 ? false : null,
  };
}

async function inspectRepo(repo: string, wanted: RegExp) {
  const commit = await request(`https://api.github.com/repos/openfootball/${repo}/commits/master`, "discovery");
  if (!commit?.body) return { revision: null as string | null, paths: [] as string[], selected: [] as string[], license: null as { path: string; sha256: string; text: string } | null, truncated: false };
  const commitJson = JSON.parse(commit.body.toString("utf8")) as { sha?: string };
  const revision = commitJson.sha ?? null;
  if (!revision) return { revision, paths: [], selected: [] as string[], license: null, truncated: false };
  const tree = await request(`https://api.github.com/repos/openfootball/${repo}/git/trees/${revision}?recursive=1`, "discovery");
  if (!tree?.body) return { revision, paths: [], selected: [] as string[], license: null, truncated: false };
  const treeJson = JSON.parse(tree.body.toString("utf8")) as { truncated?: boolean; tree?: Array<{ path: string; type: string }> };
  const paths = (treeJson.tree ?? []).filter((item) => item.type === "blob").map((item) => item.path);
  const licensePath = paths.find((path) => /^LICENSE(\.md)?$/i.test(path.split("/").pop() ?? "")) ?? null;
  let license: { path: string; sha256: string; text: string } | null = null;
  if (licensePath) {
    const file = await request(`https://raw.githubusercontent.com/openfootball/${repo}/${revision}/${licensePath}`, "discovery");
    if (file?.body) {
      license = { path: licensePath, sha256: sha256(file.body), text: file.body.toString("utf8") };
      await writeFile(join(CACHE, `${repo}--${licensePath.replace(/[^\w.]+/g, "_")}`), file.body);
    }
  }
  const selected = paths
    .filter((path) => wanted.test(path) && /202[1-5]/.test(path))
    .sort((left, right) => Number(right.match(/20\d{2}/)?.[0] ?? 0) - Number(left.match(/20\d{2}/)?.[0] ?? 0))
    .slice(0, 2);
  return { revision, paths, selected, license, truncated: treeJson.truncated === true };
}

function summarizeText(body: Buffer, year: number) {
  const parsed = parseOpenFootballText({ text: body.toString("utf8"), calendarYear: year, defaultStage: "group" });
  const summary = summarizeFixtures(parsed.fixtures);
  return {
    fixtures: summary.matches,
    participants: summary.participants,
    participantNames: summary.participantNames,
    regulationScores: summary.regulationScores,
    extraTimeScores: summary.extraTimeScores,
    shootouts: summary.shootoutScores,
    ambiguousOrDeferred: summary.ambiguousOrDeferred,
    duplicateKeys: summary.duplicateKeys.length,
    errors: parsed.errors.length,
  };
}

function summarizeJson(body: Buffer) {
  const value = JSON.parse(body.toString("utf8")) as unknown;
  const matches: Array<Record<string, unknown>> = [];
  const visit = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    const record = node as Record<string, unknown>;
    if (record.team1 && record.team2) matches.push(record);
    for (const child of Object.values(record)) visit(child);
  };
  visit(value);
  const names = new Set<string>();
  let regulation = 0;
  let extra = 0;
  let pens = 0;
  for (const match of matches) {
    if (typeof match.team1 === "string") names.add(match.team1);
    if (typeof match.team2 === "string") names.add(match.team2);
    const score = match.score;
    if (score && typeof score === "object") {
      const row = score as Record<string, unknown>;
      if (Array.isArray(row.ft)) regulation += 1;
      if (Array.isArray(row.et)) extra += 1;
      if (Array.isArray(row.p) || Array.isArray(row.pen)) pens += 1;
    }
  }
  return { fixtures: matches.length, participants: names.size, participantNames: [...names].sort(), regulationScores: regulation, extraTimeScores: extra, shootouts: pens, ambiguousOrDeferred: matches.length - regulation, duplicateKeys: 0, errors: 0 };
}

async function main() {
  assertPhase64d3aApproval("api");
  const blocked = assertPhase64d3aNotAuthorized();
  await mkdir(CACHE, { recursive: true });
  const retained = JSON.parse(await readFile(join(OPS, "phase64d3-source-plan.json"), "utf8")) as { externalRequestsThisPhase: number };
  const datasets: Dataset[] = [];
  const identityNames = new Set<string>();

  const targets = [
    { competition: "FIFA Club World Cup", repo: "club-worldcup", wanted: /2025|club/i },
    { competition: "Copa Libertadores and Copa Sudamericana", repo: "south-america", wanted: /libertadores|sudamericana|copa/i },
    { competition: "UEFA Europa League and UEFA Conference League", repo: "europe", wanted: /europa|conference|uefa/i },
  ];

  for (const target of targets) {
    const inspected = await inspectRepo(target.repo, target.wanted);
    const license = inspected.license ? classifyLicense(inspected.license.text) : null;
    const matching = inspected.selected ?? [];
    if (!inspected.revision || matching.length === 0) {
      datasets.push({
        competition: target.competition,
        repository: `openfootball/${target.repo}`,
        revision: inspected.revision,
        licensePath: inspected.license?.path ?? null,
        licenseSha256: inspected.license?.sha256 ?? null,
        licensePermitsCommercialUse: license?.commercial ?? false,
        licensePermitsRedistribution: license?.redistribution ?? false,
        attributionRequired: license?.attributionRequired ?? null,
        sourceUrl: inspected.revision ? `https://github.com/openfootball/${target.repo}/tree/${inspected.revision}` : null,
        path: null,
        sha256: null,
        byteSize: null,
        retrievedAt: null,
        fixtures: null,
        participants: null,
        regulationScores: null,
        extraTimeScores: null,
        shootouts: null,
        ambiguousOrDeferred: null,
        classification: inspected.revision ? "unavailable" : "blocked",
        note: inspected.revision
          ? "The pinned tree does not contain a matching fixture path. No other repository's license was reused."
          : "The repository commit could not be pinned.",
      });
      continue;
    }
    if (!license?.commercial) {
      datasets.push({
        competition: target.competition,
        repository: `openfootball/${target.repo}`,
        revision: inspected.revision,
        licensePath: inspected.license?.path ?? null,
        licenseSha256: inspected.license?.sha256 ?? null,
        licensePermitsCommercialUse: false,
        licensePermitsRedistribution: false,
        attributionRequired: null,
        sourceUrl: `https://github.com/openfootball/${target.repo}/tree/${inspected.revision}`,
        path: matching[0] ?? null,
        sha256: null,
        byteSize: null,
        retrievedAt: null,
        fixtures: null,
        participants: null,
        regulationScores: null,
        extraTimeScores: null,
        shootouts: null,
        ambiguousOrDeferred: null,
        classification: "restricted",
        note: "This repository's own license was not verified as CC0. The fixture file was not retrieved.",
      });
      continue;
    }
    for (const path of matching) {
      if (spent() >= MAX_EXTERNAL || ledger.retrieval >= MAX_RETRIEVAL) break;
      const file = await request(`https://raw.githubusercontent.com/openfootball/${target.repo}/${inspected.revision}/${path}`, "retrieval");
      if (!file?.body) continue;
      await writeFile(join(CACHE, `${target.repo}--${path.replace(/[^\w.]+/g, "_")}`), file.body);
      const year = Number(path.match(/20\d{2}/)?.[0] ?? 2025);
      let summary: ReturnType<typeof summarizeText> | null = null;
      try {
        summary = path.endsWith(".json") ? summarizeJson(file.body) : summarizeText(file.body, year);
      } catch {
        summary = null;
      }
      for (const name of summary?.participantNames ?? []) identityNames.add(name);
      const fixtures = summary?.fixtures ?? null;
      datasets.push({
        competition: target.competition,
        repository: `openfootball/${target.repo}`,
        revision: inspected.revision,
        licensePath: inspected.license?.path ?? null,
        licenseSha256: inspected.license?.sha256 ?? null,
        licensePermitsCommercialUse: true,
        licensePermitsRedistribution: true,
        attributionRequired: false,
        sourceUrl: `https://raw.githubusercontent.com/openfootball/${target.repo}/${inspected.revision}/${path}`,
        path,
        sha256: sha256(file.body),
        byteSize: file.body.byteLength,
        retrievedAt: new Date().toISOString(),
        fixtures,
        participants: summary?.participants ?? null,
        regulationScores: summary?.regulationScores ?? null,
        extraTimeScores: summary?.extraTimeScores ?? null,
        shootouts: summary?.shootouts ?? null,
        ambiguousOrDeferred: summary?.ambiguousOrDeferred ?? null,
        classification: !summary || (summary.errors ?? 0) > 0 || (summary.duplicateKeys ?? 0) > 0
          ? "blocked"
          : summary.ambiguousOrDeferred > 0 || fixtures === 0
            ? "verified_partial"
            : "verified_partial",
        note: "A retrieved file is not a complete historical collection. Club names are not production identities. Classification stays partial until edition structure and identity are verified.",
      });
    }
  }

  const football = await inspectRepo("football.json", /2025\/copa\.l\.json$/);
  const footballLicense = football.license ? classifyLicense(football.license.text) : null;
  if (football.revision && footballLicense?.commercial && (football.selected ?? []).includes("2025/copa.l.json") && ledger.retrieval < MAX_RETRIEVAL) {
    const file = await request(`https://raw.githubusercontent.com/openfootball/football.json/${football.revision}/2025/copa.l.json`, "retrieval");
    if (file?.body) {
      await writeFile(join(CACHE, "football.json--2025-copa.l.json"), file.body);
      const summary = summarizeJson(file.body);
      for (const name of summary.participantNames) identityNames.add(name);
      datasets.push({
        competition: "Copa Libertadores",
        repository: "openfootball/football.json",
        revision: football.revision,
        licensePath: football.license?.path ?? null,
        licenseSha256: football.license?.sha256 ?? null,
        licensePermitsCommercialUse: true,
        licensePermitsRedistribution: true,
        attributionRequired: false,
        sourceUrl: `https://raw.githubusercontent.com/openfootball/football.json/${football.revision}/2025/copa.l.json`,
        path: "2025/copa.l.json",
        sha256: sha256(file.body),
        byteSize: file.body.byteLength,
        retrievedAt: new Date().toISOString(),
        fixtures: summary.fixtures,
        participants: summary.participants,
        regulationScores: summary.regulationScores,
        extraTimeScores: summary.extraTimeScores,
        shootouts: summary.shootouts,
        ambiguousOrDeferred: summary.ambiguousOrDeferred,
        classification: summary.fixtures > 0 ? "verified_partial" : "blocked",
        note: "One retained 2025 path. This is not a 2021-2025 historical collection. The football.json license is not applied to any other repository.",
      });
    }
  }

  const retainedGaps = [
    { competition: "Saudi King's Cup", note: "No path in the retained OpenFootball organization index or the repos inspected here. Pro League AF 307 was not reused." },
    { competition: "Saudi Super Cup", note: "No path in the retained OpenFootball organization index or the repos inspected here. Edition format was not assumed." },
    { competition: "AFC Champions League Elite", note: "No verified league id or fixture path. Historical AFC Champions League, Elite, and Two were not merged." },
    { competition: "UEFA Europa League", note: "Absent from the retained Football-Data.org free list. A new free-plan probe was not repeated." },
    { competition: "UEFA Conference League", note: "Absent from the retained Football-Data.org free list. Naming changes were not turned into a new competition." },
  ];

  const fixtureTotal = datasets.reduce((sum, row) => sum + (row.fixtures ?? 0), 0);
  const evidenceBase = {
    phase: "6.4d.3a",
    at: new Date().toISOString(),
    productionFootballWrites: 0,
    approvals: { ...blocked },
    retainedPlanRequests: retained.externalRequestsThisPhase,
    requests: { ...ledger, total: spent(), remaining: MAX_EXTERNAL - spent() },
    requestLog: requests,
  };
  await writeFile(join(OPS, "phase64d3a-source-discovery.json"), JSON.stringify({ ...evidenceBase, datasets, retainedGaps }, null, 2));
  await writeFile(join(OPS, "phase64d3a-dataset-inventory.json"), JSON.stringify({ ...evidenceBase, retainedFixtures: fixtureTotal, ceiling: MAX_RETAINED_FIXTURES, datasets }, null, 2));
  await writeFile(join(OPS, "phase64d3a-license-evidence.json"), JSON.stringify({
    ...evidenceBase,
    rule: "Each repository is licensed only by its own file. A CC0 grant is not copied onto another repository.",
    datasets: datasets.map((row) => ({
      repository: row.repository,
      revision: row.revision,
      licensePath: row.licensePath,
      licenseSha256: row.licenseSha256,
      commercialUse: row.licensePermitsCommercialUse,
      redistribution: row.licensePermitsRedistribution,
      attributionRequired: row.attributionRequired,
    })),
  }, null, 2));
  await writeFile(join(OPS, "phase64d3a-source-coverage.json"), JSON.stringify({ ...evidenceBase, datasets, retainedGaps }, null, 2));
  await writeFile(join(OPS, "phase64d3a-score-semantics.json"), JSON.stringify({
    ...evidenceBase,
    rules: [
      "Shootout goals are not ordinary match goals.",
      "A shootout does not imply extra time.",
      "An untied second leg followed by penalties can be valid when the aggregate is tied.",
      "A cumulative extra-time score is not used to invent the regulation score.",
      "Ambiguous score periods stay deferred.",
    ],
    schema: {
      stage: "core.competition_stages and matches.stage_id exist. New rows in prior imports left stage_id null when the writer had no stage column.",
      round: "matches.round_name stores source round text.",
      leg: "No leg column.",
      aggregate: "No aggregate-score columns.",
      bracket: "No bracket relationship table.",
      migrationProposal: "Not required for this preparation phase. A later phase can add leg and aggregate columns only with a separate migration approval.",
    },
    datasets: datasets.map((row) => ({
      path: row.path,
      regulationScores: row.regulationScores,
      extraTimeScores: row.extraTimeScores,
      shootouts: row.shootouts,
      ambiguousOrDeferred: row.ambiguousOrDeferred,
    })),
  }, null, 2));
  await writeFile(join(OPS, "phase64d3a-club-identity-plan.json"), JSON.stringify({
    ...evidenceBase,
    productionMappingsApplied: false,
    merges: 0,
    profilesCreated: 0,
    resolutionOrder: ["exact provider mapping", "verified cross-provider identity", "strong compatible evidence", "indexed candidate matching", "ambiguous review"],
    nameOnlyRejected: true,
    candidates: [...identityNames].sort().map((name) => ({
      name,
      resolution: "ambiguous",
      reason: "The name appears in a candidate file and has no exact provider mapping in this phase.",
    })),
  }, null, 2));
  console.log(JSON.stringify({ ok: true, requests: evidenceBase.requests, datasets: datasets.length, fixtures: fixtureTotal }));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
