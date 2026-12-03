/** Phase 6.5A media approvals. Earlier tokens are rejected. */

const MEDIA_ENV = "OWNER_PHASE65A_MEDIA_APPROVAL_TOKEN";
const IMPORT_ENV = "OWNER_PHASE65A_IMPORT_APPROVAL_TOKEN";
const MEDIA = "OWNER_PHASE65A_MEDIA_OK";
const IMPORT = "OWNER_PHASE65A_IMPORT_OK";
const FORBIDDEN = [
  "OWNER_PHASE64E_AUDIT_OK",
  "OWNER_PHASE64D3A_API_OK",
  "OWNER_PHASE64D3A_RESTORE_OK",
  "OWNER_PHASE64D2C2_API_OK",
  "OWNER_PHASE64D2C2_IMPORT_OK",
];

function readToken(env: string, expected: string) {
  const actual = process.env[env]?.trim() ?? null;
  if (actual && FORBIDDEN.includes(actual)) {
    throw new Error(`Fail-closed: do not reuse a previous phase token in ${env}.`);
  }
  if (actual !== expected) throw new Error(`Fail-closed: set ${env}=${expected}.`);
  return expected;
}

export function assertPhase65aApprovals() {
  const media = readToken(MEDIA_ENV, MEDIA);
  const imported = readToken(IMPORT_ENV, IMPORT);
  if (process.env.OWNER_BACKUP_DUMP_APPROVAL !== "YES" || process.env.OWNER_BACKUP_UPLOAD_APPROVAL !== "YES") {
    throw new Error("Fail-closed: backup dump and upload approvals are required.");
  }
  return {
    media,
    import: imported,
    backupDump: "YES" as const,
    backupUpload: "YES" as const,
    footballCorrections: "not_authorized" as const,
    cleanup: "not_authorized" as const,
    migration: "not_authorized" as const,
  };
}
