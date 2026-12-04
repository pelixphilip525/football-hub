import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { assertIsolatedTestBranchGate } from "../src/lib/db/test-branch";
import {
  assessSyncApply,
  assertSyncApproval,
  buildSyncPlan,
  executeCurrentSeasonSync,
  type StoredScore,
  type SyncMode,
} from "../src/lib/ingestion/current-season-sync";

const MODES = new Set<SyncMode>(["plan", "fixtures", "results", "standings", "all"]);

function arg(name: string) {
  const hit = process.argv.find((item) => item.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
}

function flag(name: string) {
  return process.argv.includes(`--${name}`);
}

const mode = (arg("mode") ?? "plan") as SyncMode;
if (!MODES.has(mode)) {
  console.log(JSON.stringify({ ok: false, blockers: ["mode must be plan, fixtures, results, standings, or all"] }));
  process.exit(2);
}

const apply = flag("apply");
const dryRun = flag("dry-run") || !apply;
const checkpointPath = path.join(process.cwd(), ".tmp", "football-sync", "checkpoint.json");
const completed = existsSync(checkpointPath) && flag("resume")
  ? (JSON.parse(readFileSync(checkpointPath, "utf8")) as { completed?: string[] }).completed ?? []
  : [];

const plan = buildSyncPlan({
  mode,
  now: new Date(),
  competition: arg("competition"),
  from: arg("from"),
  to: arg("to"),
  requestLimit: arg("request-limit") ? Number(arg("request-limit")) : 8,
  completed,
  dryRun,
});

if (!apply) {
  console.log(JSON.stringify({ ok: true, applied: false, resumed: completed.length, ...plan }, null, 2));
  process.exit(0);
}

const approval = assertSyncApproval(process.env.OWNER_FOOTBALL_SYNC_APPROVAL);
if (!approval.ok) {
  console.log(JSON.stringify({ ok: false, applied: false, blockers: approval.blockers }));
  process.exit(2);
}
if (arg("target") !== "isolated_test") {
  console.log(JSON.stringify({ ok: false, applied: false, blockers: ["isolated_test_target_required"] }));
  process.exit(2);
}

const fixture = arg("fixture");
if (fixture) {
  const full = path.resolve(fixture);
  if (!full.startsWith(path.resolve(process.cwd()))) {
    console.log(JSON.stringify({ ok: false, applied: false, blockers: ["fixture_outside_workspace"] }));
    process.exit(2);
  }
  const payloads = JSON.parse(readFileSync(full, "utf8")) as Record<string, unknown>;
  const stored = new Map<string, StoredScore>();
  void executeCurrentSeasonSync({
    requests: plan.requests,
    quotaRemaining: plan.requestLimit,
    fetch: async (request) => payloads[request.id] ?? { matches: [] },
    loadStored: async (id) => stored.get(id) ?? null,
    resolveTeam: async (id) => id,
    persist: async (row) => {
      stored.set(row.externalId, { status: row.decision.status, homeFt: row.decision.homeFt, awayFt: row.decision.awayFt });
    },
  }).then((result) => {
    mkdirSync(path.dirname(checkpointPath), { recursive: true });
    writeFileSync(checkpointPath, JSON.stringify({ completed: [...completed, ...result.completed] }, null, 2));
    console.log(JSON.stringify({ ok: true, applied: false, target: "fixture", resumed: completed.length, ...result }, null, 2));
  });
} else {

const branch = assertIsolatedTestBranchGate(process.env);
const assessment = assessSyncApply({
  token: process.env.OWNER_FOOTBALL_SYNC_APPROVAL,
  target: "isolated_test",
  branchOk: branch.ok,
  backupRecoverable: process.env.FOOTBALL_SYNC_BACKUP_RECOVERABLE === "1",
  quotaAvailable: true,
});
console.log(JSON.stringify({
  ok: false,
  applied: false,
  blockers: assessment.blockers,
  note: "Live provider retrieval stays closed until the isolated TEST branch and a recoverable backup both pass. No production database was opened.",
}));
process.exit(2);
}
