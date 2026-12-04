/**
 * Independent media collector. Dry-run is the default.
 * Production import requires OWNER_MEDIA_COLLECT_APPROVAL and is not implied by earlier phase tokens.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { COLLECTION_CATEGORIES, emptyCheckpoint, planCandidates, retryableIds, selectedCategories, type CollectionCheckpoint } from "../src/lib/media/collection/engine";
import { PROVIDER_PERMISSIONS } from "../src/lib/media/collection/permissions";
import { executeCollection, loadEligible, readCollectGates } from "./media-live";

const STATE = join(process.cwd(), ".tmp", "media-collect");
const CHECKPOINT = join(STATE, "checkpoint.json");
const COVERAGE = join(process.cwd(), "docs", "ops", "media-collection-coverage.json");
const ASSETS = join(process.cwd(), "docs", "ops", "media-asset-inventory.json");
function arg(name: string) {
  const hit = process.argv.find((item) => item.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
}

function has(name: string) {
  return process.argv.includes(`--${name}`);
}

async function loadCheckpoint(): Promise<CollectionCheckpoint> {
  try {
    return JSON.parse(await readFile(CHECKPOINT, "utf8")) as CollectionCheckpoint;
  } catch {
    return emptyCheckpoint();
  }
}

async function saveCheckpoint(checkpoint: CollectionCheckpoint) {
  await mkdir(STATE, { recursive: true });
  await writeFile(CHECKPOINT, JSON.stringify(checkpoint, null, 2));
}

async function coverageRows() {
  const { primary } = openPrimaryAndTestTargets();
  try {
    const rows = await primary.sql<Array<{ category: string; entities: number; images: number }>>`
      select * from (
        select 'competitions' as category, (select count(*)::int from core.competitions) as entities,
          (select count(*)::int from core.media_assets where media_category = 'competition_logo') as images
        union all
        select 'clubs', (select count(*)::int from core.teams where team_kind = 'club'),
          (select count(*)::int from core.media_assets where media_category = 'club_crest')
        union all
        select 'national-teams', (select count(*)::int from core.teams where team_kind = 'national'),
          (select count(*)::int from core.media_assets where media_category = 'national_emblem')
        union all
        select 'players', (select count(*)::int from core.players),
          (select count(*)::int from core.media_assets where media_category = 'player_photo')
        union all
        select 'coaches', (select count(*)::int from core.coaches),
          (select count(*)::int from core.media_assets where media_category = 'coach_photo')
        union all
        select 'stadiums', (select count(*)::int from core.stadiums),
          (select count(*)::int from core.media_assets where media_category = 'stadium_photo')
        union all
        select 'flags', (select count(*)::int from core.countries),
          (select count(*)::int from core.media_assets where media_category = 'country_flag')
        union all
        select 'trophies', 0, (select count(*)::int from core.media_assets where media_category in ('trophy', 'award'))
        union all
        select 'history', 0, (select count(*)::int from core.media_assets where media_category in ('historical_photo', 'historical_branding'))
      ) coverage
    `;
    return rows.map((row) => ({
      category: row.category,
      entities: Number(row.entities),
      images: Number(row.images),
      missing: Math.max(0, Number(row.entities) - Number(row.images)),
    }));
  } finally {
    await primary.end();
  }
}

async function main() {
  const command = process.argv[2] ?? "coverage";
  if ((has("apply") || command === "retry") && command !== "assets") {
    const gates = await readCollectGates();
    if (!gates.ok) {
      console.log(JSON.stringify({ ok: false, blockers: gates.blockers }));
      process.exit(2);
    }
  }
  if (command === "assets") {
    await writeFile(ASSETS, JSON.stringify({
      phase: "media-collector",
      prepared: [
        "/placeholders/competition.svg",
        "/placeholders/club.svg",
        "/placeholders/national-team.svg",
        "/placeholders/player.svg",
        "/placeholders/coach.svg",
        "/placeholders/stadium.svg",
        "/placeholders/flag.svg",
        "/placeholders/trophy.svg",
        "/placeholders/history.svg",
      ],
      missingPhotographicAssets: [
        "Football Hub logo, light and dark variants",
        "Favicon and application icons",
        "Homepage hero photograph",
        "Login and registration backgrounds",
        "Stadium photographic backgrounds",
        "Pitch and Dream XI formation graphics",
        "Social sharing templates",
        "Ronaldo-inspired loading animation",
      ],
      note: "Placeholders are original geometric marks. They are not photographs of real players, coaches, or stadiums.",
    }, null, 2));
    console.log(JSON.stringify({ ok: true, wrote: "docs/ops/media-asset-inventory.json" }));
    return;
  }
  const coverage = await coverageRows();
  if (command === "inventory" || command === "coverage" || command === "plan") {
    const body = {
      generatedAt: new Date().toISOString(),
      dryRun: true,
      providers: PROVIDER_PERMISSIONS.map((item) => ({ provider: item.provider, enabled: item.enabled })),
      coverage,
      priority: COLLECTION_CATEGORIES,
    };
    if (command === "coverage") await writeFile(COVERAGE, JSON.stringify(body, null, 2));
    console.log(JSON.stringify(body));
    return;
  }
  const type = arg("type") ?? "all";
  const categories = selectedCategories(type);
  const checkpoint = has("resume") || command === "retry" ? await loadCheckpoint() : emptyCheckpoint();
  const limits = {
    requests: Number(arg("request-limit") ?? 100),
    uploadBytes: Number(arg("byte-budget") ?? 10_000_000),
  };
  const planned = categories.map((category) => {
    const row = coverage.find((item) => item.category === category);
    const ids = Array.from({ length: row?.missing ?? 0 }, (_, index) => `${category}-missing-${index + 1}`);
    const candidates = command === "retry" ? retryableIds(checkpoint) : planCandidates({ category, entityIds: ids, checkpoint });
    return { category, candidates: candidates.length };
  });
  if (command === "verify") {
    console.log(JSON.stringify({ ok: true, mode: "read-only", coverage, checkpointCompleted: checkpoint.completed.length }));
    return;
  }
  const apply = has("apply") || command === "retry";
  if (!apply) {
    console.log(JSON.stringify({
      ok: true,
      command,
      dryRun: true,
      concurrency: Number(arg("concurrency") ?? 1),
      limits,
      planned,
      providersEnabled: PROVIDER_PERMISSIONS.filter((item) => item.enabled).map((item) => item.provider),
    }));
    return;
  }
  const gates = await readCollectGates();
  if (!gates.ok) {
    console.log(JSON.stringify({ ok: false, blockers: gates.blockers }));
    process.exit(2);
  }
  const { primary } = openPrimaryAndTestTargets();
  try {
    const loaded = await loadEligible(primary.sql, categories);
    const wanted = command === "retry" ? new Set(retryableIds(checkpoint)) : null;
    const items = wanted ? loaded.filter((item) => wanted.has(`${item.category}:${item.entityId}`)) : loaded;
    const retryBase = command === "retry" ? { ...checkpoint, transient: [] } : checkpoint;
    const next = await executeCollection({
      sql: primary.sql,
      items,
      checkpoint: retryBase,
      limits,
      concurrency: Number(arg("concurrency") ?? 1),
    });
    await saveCheckpoint(next);
    console.log(JSON.stringify({
      ok: true,
      command,
      dryRun: false,
      considered: items.length,
      completed: next.completed.length,
      permanent: next.permanent.length,
      transient: next.transient.length,
      requests: next.ledger.requests,
      uploads: next.ledger.uploads,
    }));
  } finally {
    await primary.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
