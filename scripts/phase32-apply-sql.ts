/**
 * Apply pending Phase 3 SQL on the isolated test branch with clear per-statement errors.
 * Uses TEST_DATABASE_DIRECT_URL only. Records drizzle migration hash on success.
 *
 * For rehearsal recovery after a partial apply, skips idempotent "already exists"
 * errors on CREATE TABLE / INDEX only — never skips unexpected failures.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { getTestBranchUrls, requireIsolatedTestBranch } from "../src/lib/db/test-branch";

function isAlreadyExistsError(message: string): boolean {
  return (
    /already exists/i.test(message) ||
    /duplicate key value violates unique constraint/i.test(message)
  );
}

async function main() {
  const gate = requireIsolatedTestBranch();
  const { direct } = getTestBranchUrls();
  const phase3Sql = readFileSync("drizzle/0001_phase3_football_schema.sql", "utf8");
  const phase3Hash = createHash("sha256").update(phase3Sql).digest("hex");

  const sql = postgres(direct, {
    max: 1,
    idle_timeout: 20,
    connect_timeout: 30,
    onnotice: () => undefined,
  });

  try {
    const history = await sql<{ hash: string }[]>`
      select hash from drizzle.__drizzle_migrations order by created_at
    `;
    if (history.some((h) => h.hash === phase3Hash)) {
      console.log(
        JSON.stringify({
          ok: true,
          skipped: true,
          reason: "phase3_hash_already_recorded",
          target: gate.expectedBranchName,
        }),
      );
      return;
    }

    const executable = phase3Sql
      .split(/-->\s*statement-breakpoint\s*/g)
      .map((s) => s.trim())
      .filter((s) => /(?:CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|COMMENT)\b/i.test(s));

    console.log(
      JSON.stringify({
        ok: true,
        phase: "3.2-apply-sql",
        target: "isolated-test-branch",
        expectedBranchName: gate.expectedBranchName,
        statementCount: executable.length,
        note: "Applying Phase 3 statements; values/URLs not logged.",
      }),
    );

    let applied = 0;
    let skippedExisting = 0;
    for (const statement of executable) {
      try {
        await sql.unsafe(statement);
        applied += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const isCreate =
          /^\s*(--[^\n]*\n)*\s*CREATE\s+(TABLE|UNIQUE\s+INDEX|INDEX|SCHEMA)/i.test(
            statement,
          );
        const isAddColumnIfNotExists = /ADD COLUMN IF NOT EXISTS/i.test(statement);
        const isAddConstraint = /ADD CONSTRAINT/i.test(statement);
        if (
          (isCreate || isAddColumnIfNotExists || isAddConstraint) &&
          isAlreadyExistsError(message)
        ) {
          skippedExisting += 1;
          continue;
        }
        const preview = statement.replace(/\s+/g, " ").slice(0, 160);
        console.error(
          JSON.stringify(
            {
              ok: false,
              failedAtStatementIndex: applied + skippedExisting,
              statementPreview: preview,
              error: message,
            },
            null,
            2,
          ),
        );
        process.exit(1);
      }
    }

    await sql`
      insert into drizzle.__drizzle_migrations (hash, created_at)
      values (${phase3Hash}, ${Date.now()})
    `;

    console.log(
      JSON.stringify({
        ok: true,
        appliedStatements: applied,
        skippedExisting,
        phase3HashPrefix: phase3Hash.slice(0, 12),
        historyRecorded: true,
      }),
    );
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
