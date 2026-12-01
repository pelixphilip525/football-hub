/**
 * Apply pending Drizzle migrations to the isolated Phase 3.2 test branch ONLY.
 * Uses drizzle.config.rehearsal.ts → TEST_DATABASE_DIRECT_URL.
 */
import { spawnSync } from "node:child_process";
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { assertIsolatedTestBranchGate } from "../src/lib/db/test-branch";

const gate = assertIsolatedTestBranchGate();
if (!gate.ok) {
  console.error(
    JSON.stringify(
      {
        ok: false,
        phase: "3.2-migrate",
        blocked: true,
        code: gate.code,
        message: gate.message,
      },
      null,
      2,
    ),
  );
  process.exit(2);
}

console.log(
  JSON.stringify(
    {
      ok: true,
      phase: "3.2-migrate",
      target: "isolated-test-branch",
      expectedBranchName: gate.expectedBranchName,
      config: "drizzle.config.rehearsal.ts",
      note: "Invoking drizzle-kit migrate against TEST_DATABASE_DIRECT_URL only.",
    },
    null,
    2,
  ),
);

const result = spawnSync(
  process.platform === "win32" ? "npx.cmd" : "npx",
  ["drizzle-kit", "migrate", "--config=drizzle.config.rehearsal.ts"],
  {
    cwd: process.cwd(),
    encoding: "utf8",
    env: process.env,
    shell: process.platform === "win32",
  },
);

const combined = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
// Strip any accidental connection-looking substrings from output before printing.
const scrubbed = combined.replace(
  /postgres(?:ql)?:\/\/[^\s"'\\]+/gi,
  "postgresql://***",
);

console.log(scrubbed);
if (result.status !== 0) {
  process.exit(result.status ?? 1);
}
