/**
 * Phase 5.2 — report PostgreSQL client tool availability (Neon PG 18).
 * Never prints connection strings.
 */
import { checkPgTools } from "../src/lib/ingestion/pg-tools";

const report = checkPgTools(18);
console.log(
  JSON.stringify(
    {
      ok: report.ok,
      serverTargetMajor: report.serverTargetMajor,
      tools: report.tools,
      notes: report.notes,
      installRequirements: report.ok ? [] : report.installRequirements,
      backupOpsAllowed: report.ok,
    },
    null,
    2,
  ),
);
process.exit(report.ok ? 0 : 2);
