import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { assertSyncApproval, buildSyncPlan, type SyncMode } from "../src/lib/ingestion/current-season-sync";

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

if (apply) {
  const gate = assertSyncApproval(process.env.OWNER_FOOTBALL_SYNC_APPROVAL);
  if (!gate.ok) {
    console.log(JSON.stringify({ ok: false, applied: false, blockers: gate.blockers }));
    process.exit(2);
  }
  console.log(JSON.stringify({
    ok: false,
    applied: false,
    blockers: ["isolated_test_target_required"],
    note: "Production apply stays closed in this command until an isolated TEST target is selected. Dry-run still prints the request plan.",
  }));
  process.exit(2);
}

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

console.log(JSON.stringify({ ok: true, applied: false, dryRun: true, resumed: completed.length, ...plan }, null, 2));
