import { spawn } from "node:child_process";
import { loadLocalEnv } from "../src/lib/env/load-local";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";

loadLocalEnv();

const testPooled = process.env.TEST_DATABASE_URL?.trim();
const testDirect = process.env.TEST_DATABASE_DIRECT_URL?.trim();
const prodPooled = process.env.DATABASE_URL?.trim();
if (!testPooled || !testDirect || !prodPooled) throw new Error("TEST and production database env are required");

const testHost = parseEndpointIdentity(testPooled).hostFingerprint;
const prodHost = parseEndpointIdentity(prodPooled).hostFingerprint;
if (testHost === prodHost) throw new Error("TEST host matches production");

process.env.DATABASE_URL = testPooled;
process.env.DATABASE_DIRECT_URL = testDirect;

async function main() {
  const { loadEnvConfig } = await import("@next/env");
  loadEnvConfig(process.cwd(), true);
  const after = parseEndpointIdentity(process.env.DATABASE_URL ?? "").hostFingerprint;
  if (after !== testHost || after === prodHost) throw new Error("Next kept a database host other than TEST");
  console.log(JSON.stringify({ port: 3002, database: "test", host: after, envFileDidNotReplaceTest: true }));

  const child = spawn("npx", ["next", "start", "-p", "3002"], {
    stdio: "inherit",
    env: process.env,
    shell: true,
  });
  child.on("exit", (code) => process.exit(code ?? 0));
}

main();
