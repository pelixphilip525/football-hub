/**
 * Verifies drizzle-kit generate is a no-op against the current snapshot baseline.
 * Uses an isolated output directory under .tmp so primary drizzle/ is untouched.
 */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tempRoot = path.join(root, ".tmp", "drizzle-gen-check");
const tempOut = path.join(tempRoot, "drizzle");
const tempConfig = path.join(tempRoot, "drizzle.config.cjs");

rmSync(tempRoot, { recursive: true, force: true });
mkdirSync(tempOut, { recursive: true });
cpSync(path.join(root, "drizzle", "meta"), path.join(tempOut, "meta"), {
  recursive: true,
});

for (const tag of ["0000_phase2_schemas", "0001_phase3_football_schema"]) {
  writeFileSync(path.join(tempOut, `${tag}.sql`), `-- stub for ${tag}\n`);
}

const schemaPath = "./src/lib/db/schema/index.ts";
const outRel = "./.tmp/drizzle-gen-check/drizzle";
writeFileSync(
  tempConfig,
  `module.exports = {
  schema: ${JSON.stringify(schemaPath)},
  out: ${JSON.stringify(outRel)},
  dialect: "postgresql",
  dbCredentials: { url: "postgresql://localhost:5432/football_hub" },
  strict: true,
  schemaFilter: ["core","matches","statistics","history","ingestion","system","app"],
};
`,
);

try {
  // Relative config path avoids Windows argv splitting on spaces in absolute paths.
  const result = spawnSync(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["drizzle-kit", "generate", "--config=./.tmp/drizzle-gen-check/drizzle.config.cjs"],
    {
      cwd: root,
      encoding: "utf8",
      env: process.env,
      shell: process.platform === "win32",
    },
  );

  const combined = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  const sqlFiles = existsSync(tempOut)
    ? readdirSync(tempOut).filter((f) => f.endsWith(".sql"))
    : [];

  const noChange = /No schema changes, nothing to migrate/i.test(combined);
  const unexpected = sqlFiles.filter(
    (f) =>
      !["0000_phase2_schemas.sql", "0001_phase3_football_schema.sql"].includes(f),
  );

  const report = {
    ok: result.status === 0 && noChange && unexpected.length === 0,
    exitCode: result.status,
    noChange,
    unexpectedMigrations: unexpected,
    tempOut: outRel,
  };

  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) {
    console.error(combined);
    process.exit(1);
  }
} finally {
  rmSync(tempRoot, { recursive: true, force: true });
}
