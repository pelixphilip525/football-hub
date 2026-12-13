import { loadLocalEnv } from "../src/lib/env/load-local";
import { assessHistoryApply, buildHistoryPlan } from "../src/lib/heritage/collection";

loadLocalEnv();

function flag(name: string) {
  return process.argv.includes(`--${name}`);
}

const mode = flag("resume") ? "resume" : flag("apply") ? "apply" : "plan";
const gate = assessHistoryApply(process.env, mode === "apply");
const plan = buildHistoryPlan();
const blockers = mode === "apply" ? [...gate.blockers, "retrieval_not_enabled"] : gate.blockers;
const report = { command: mode, provider: plan.provider, endpoint: plan.endpoint, requests: 0, retrieval: false, applied: false, blockers, checkpoint: mode === "resume" ? "none" : null, note: plan.note };
if (mode === "apply") {
  console.log(JSON.stringify(report));
  process.exit(2);
}
console.log(JSON.stringify(report));
