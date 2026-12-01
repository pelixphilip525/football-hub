/**
 * PostgreSQL client tool detection for backup/restore.
 * Neon primary is PostgreSQL 18 — client tools should be 18.x compatible.
 */
import { spawnSync } from "node:child_process";

export type PgToolName = "pg_dump" | "pg_restore" | "psql";

export type PgToolStatus = {
  name: PgToolName;
  available: boolean;
  version: string | null;
  major: number | null;
  pathHint: string | null;
};

export type PgToolsReport = {
  ok: boolean;
  serverTargetMajor: number;
  tools: PgToolStatus[];
  installRequirements: string[];
  notes: string[];
};

const TARGET_MAJOR = 18;

function parseMajor(versionText: string | null): number | null {
  if (!versionText) return null;
  const m = versionText.match(/(\d+)\.(\d+)/);
  return m ? Number(m[1]) : null;
}

function probe(name: PgToolName): PgToolStatus {
  const result = spawnSync(name, ["--version"], { encoding: "utf8" });
  if (result.error || result.status !== 0) {
    return {
      name,
      available: false,
      version: null,
      major: null,
      pathHint: null,
    };
  }
  const version = (result.stdout || result.stderr || "").trim();
  return {
    name,
    available: true,
    version,
    major: parseMajor(version),
    pathHint: name,
  };
}

export function checkPgTools(serverMajor = TARGET_MAJOR): PgToolsReport {
  const tools = (["pg_dump", "pg_restore", "psql"] as const).map(probe);
  const missing = tools.filter((t) => !t.available).map((t) => t.name);
  const incompatible = tools.filter(
    (t) => t.available && t.major != null && t.major < serverMajor - 1,
  );

  const installRequirements = [
    "Install PostgreSQL 18 client tools (Windows):",
    "  - Download: https://www.enterprisedb.com/download-postgresql-binaries or https://www.postgresql.org/download/windows/",
    "  - Or: winget install PostgreSQL.PostgreSQL.18 (then add bin/ to PATH)",
    "  - Or: choco install postgresql18 (client/bin path)",
    "Ensure pg_dump, pg_restore, and psql are on PATH and report major >= 17 (prefer 18).",
    "Do not substitute plain SQL exports for custom-format recoverable backups.",
  ];

  const notes: string[] = [
    `Neon Football Hub primary targets PostgreSQL ${serverMajor}.`,
  ];
  if (missing.length) {
    notes.push(`Missing tools: ${missing.join(", ")}. Backup/restore operations must stop.`);
  }
  for (const t of incompatible) {
    notes.push(
      `${t.name} version ${t.version} may be incompatible with server ${serverMajor}; upgrade client tools.`,
    );
  }

  return {
    ok: missing.length === 0 && incompatible.length === 0,
    serverTargetMajor: serverMajor,
    tools,
    installRequirements,
    notes,
  };
}

export function requirePgTools(serverMajor = TARGET_MAJOR): PgToolsReport {
  const report = checkPgTools(serverMajor);
  if (!report.ok) {
    const err = new Error(
      `PostgreSQL client tools unavailable or incompatible. ${report.notes.join(" ")}`,
    );
    (err as Error & { report: PgToolsReport }).report = report;
    throw err;
  }
  return report;
}
