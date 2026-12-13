import { readFileSync, writeFileSync } from "node:fs";
import { loadLocalEnv } from "../src/lib/env/load-local";
import { openDatabaseTarget } from "../src/lib/db/target-client";

loadLocalEnv();

const TEAM_ID = "0eb9651a-04e6-4138-93b1-76993a15f20c";
const EXTERNAL_ID = "2016";
const PLAN = "docs/ops/phase16a5-cl-identity.json";

function fail(reason: string, extra: Record<string, unknown> = {}): never {
  console.log(JSON.stringify({ ok: false, linked: false, reason, ...extra }));
  process.exit(1);
}

async function main() {
  const recovery = JSON.parse(readFileSync("docs/ops/phase16a5-clean-restore-evidence.json", "utf8")) as { cleanRestoreVerified?: boolean; restoreErrors?: number };
  if (recovery.cleanRestoreVerified !== true || recovery.restoreErrors !== 0) fail("restore-not-verified");
  const direct = process.env.DATABASE_DIRECT_URL?.trim();
  const pooled = process.env.DATABASE_URL?.trim();
  if (!direct || !pooled) fail("database-urls-missing");
  const primary = openDatabaseTarget({ kind: "primary", pooledUrl: pooled, directUrl: direct });
  try {
    const host = primary.identity.hostFingerprint.replace("-pooler", "");
    if (!host.startsWith("ep-blue-frog-bi1rmaxd") || primary.identity.databaseName !== "neondb") fail("wrong-target");
    const teams = await primary.sql<{ name: string; team_kind: string; is_archived: boolean; iso2: string | null; entity_id: string }[]>`
      select t.name, t.team_kind, t.is_archived, c.iso2, t.entity_id::text
      from core.teams t
      left join core.countries c on c.id = t.country_id
      where t.id = ${TEAM_ID}::uuid`;
    const team = teams[0];
    if (!team || teams.length !== 1) fail("team-missing");
    if (team.name !== "Lask Linz" || team.team_kind !== "club" || team.is_archived || team.iso2 !== "AT") {
      fail("team-guard", { name: team.name, teamKind: team.team_kind, archived: team.is_archived, iso2: team.iso2 });
    }
    const existing = await primary.sql<{ external_id: string; entity_id: string }[]>`
      select e.external_id, e.canonical_entity_id::text as entity_id
      from ingestion.external_entity_ids e
      where e.provider_code = 'football_data' and e.entity_kind = 'club'
        and (e.external_id = ${EXTERNAL_ID} or e.canonical_entity_id = ${team.entity_id}::uuid)`;
    if (existing.some((row) => row.external_id === EXTERNAL_ID && row.entity_id === team.entity_id)) {
      console.log(JSON.stringify({ ok: true, linked: true, already: true }));
      return;
    }
    if (existing.length > 0) fail("mapping-conflict", { rows: existing.length });
    const inserted = await primary.sql<{ external_id: string }[]>`
      insert into ingestion.external_entity_ids (provider_code, entity_kind, external_id, canonical_entity_id)
      select 'football_data', 'club', ${EXTERNAL_ID}, t.entity_id
      from core.teams t
      join core.countries c on c.id = t.country_id
      where t.id = ${TEAM_ID}::uuid
        and t.name = 'Lask Linz'
        and t.team_kind = 'club'
        and t.is_archived = false
        and c.iso2 = 'AT'
      returning external_id`;
    if (inserted.length !== 1) fail("insert-mismatch", { rows: inserted.length });
    const country = await primary.sql<{ iso2: string | null }[]>`
      select c.iso2 from core.teams t join core.countries c on c.id = t.country_id where t.id = ${TEAM_ID}::uuid`;
    if (country[0]?.iso2 !== "AT") fail("country-changed");
    const plan = JSON.parse(readFileSync(PLAN, "utf8")) as Record<string, unknown>;
    plan.approved = true;
    plan.productionWrites = true;
    plan.providerRequests = 0;
    plan.linkedAt = new Date().toISOString();
    plan.link = { externalId: EXTERNAL_ID, teamId: TEAM_ID, countryUnchanged: true, clubCreated: false };
    writeFileSync(PLAN, `${JSON.stringify(plan, null, 2)}\n`);
    console.log(JSON.stringify({ ok: true, linked: true, already: false, country: "AT", clubCreated: false }));
  } finally {
    await primary.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "link failed";
  console.log(JSON.stringify({ ok: false, linked: false, reason: message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]") }));
  process.exit(1);
});
