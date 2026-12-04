import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";

async function main() {
  const { primary, test } = openPrimaryAndTestTargets();
  const primarySize = await primary.sql`select pg_database_size(current_database())::bigint as bytes, (select count(*)::int from core.media_assets) as media`;
  const testSize = await test.sql`select pg_database_size(current_database())::bigint as bytes`;
  console.log(JSON.stringify({ primary: Number(primarySize[0]?.bytes), media: primarySize[0]?.media, test: Number(testSize[0]?.bytes) }));
  await primary.end();
  await test.end();
}
main();
