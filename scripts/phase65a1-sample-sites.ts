import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";

async function main() {
  const { primary } = openPrimaryAndTestTargets();
  const rows = await primary.sql<{ website_url: string }[]>`
    select website_url from core.club_profiles where website_url is not null limit 12
  `;
  console.log(rows.map((row) => row.website_url).join("\n"));
  await primary.end();
}
main();
