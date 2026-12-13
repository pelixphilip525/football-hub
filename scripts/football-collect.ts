import { buildCollectorPlan, COLLECTOR_CATALOG } from "../src/lib/ingestion/collector-catalog";

function flag(name: string) {
  const prefix = `--${name}=`;
  const found = process.argv.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : null;
}

const category = flag("category");
const apply = process.argv.includes("--apply");
const plan = category ? buildCollectorPlan(category) : null;

if (!category) {
  console.log(JSON.stringify({
    ok: true,
    command: "plan",
    categories: COLLECTOR_CATALOG.map((item) => ({ category: item.category, status: item.status, retrieval: item.retrieval })),
    requests: 0,
    retrieval: false,
    scheduler: "off",
    worker: "off",
  }));
  process.exit(0);
}

const blockers = [...(plan && "blockers" in plan ? plan.blockers : ["unknown_category"])];
if (apply) blockers.push("production_import_not_approved");

console.log(JSON.stringify({
  ok: !apply && plan?.ok === true,
  command: apply ? "apply" : "plan",
  ...plan,
  blockers,
  requests: 0,
  retrieval: false,
  note: "No provider request was sent and no database was opened.",
}));
process.exit(apply || plan?.ok !== true ? 2 : 0);
