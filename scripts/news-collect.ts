import { loadLocalEnv } from "../src/lib/env/load-local";
import { NEWS_SOURCES, assessNewsApply, buildNewsPlan } from "../src/lib/news/collection";

loadLocalEnv();

function flag(name: string) {
  return process.argv.includes(`--${name}`);
}

if (flag("sources")) {
  console.log(JSON.stringify({ sources: NEWS_SOURCES.map((source) => ({ id: source.id, name: source.name, enabled: source.enabled, feed: Boolean(source.feedUrl), images: source.images, storage: source.storage })) }));
  process.exit(0);
}

const mode = flag("resume") ? "resume" : flag("apply") ? "apply" : "plan";
const gate = assessNewsApply(process.env, mode === "apply");
const plan = buildNewsPlan();
const blockers = mode === "apply" ? [...gate.blockers, "retrieval_not_enabled"] : gate.blockers;
const report = { command: mode, enabledSources: plan.enabledSources, registeredSources: plan.registeredSources, articles: plan.articles, requests: 0, retrieval: false, applied: false, blockers, checkpoint: mode === "resume" ? "none" : null };
if (mode === "apply") {
  console.log(JSON.stringify(report));
  process.exit(2);
}
console.log(JSON.stringify(report));
