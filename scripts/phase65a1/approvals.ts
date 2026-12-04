/** Phase 6.5A.1 approvals. Earlier tokens, including Phase 6.5A, are rejected. */

const REQUIRED = [
  ["OWNER_PHASE65A1_MEDIA_APPROVAL_TOKEN", "OWNER_PHASE65A1_MEDIA_OK"],
  ["OWNER_PHASE65A1_IDENTITY_APPROVAL_TOKEN", "OWNER_PHASE65A1_IDENTITY_OK"],
  ["OWNER_PHASE65A1_IMPORT_APPROVAL_TOKEN", "OWNER_PHASE65A1_IMPORT_OK"],
  ["OWNER_PHASE65A1_RESTORE_APPROVAL_TOKEN", "OWNER_PHASE65A1_RESTORE_OK"],
] as const;

const FORBIDDEN = [
  "OWNER_PHASE65A_MEDIA_OK",
  "OWNER_PHASE65A_IMPORT_OK",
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

export function assertPhase65a1Approvals() {
  const [media, identity, imported, restore] = REQUIRED.map(([env, expected]) => readToken(env, expected));
  if (process.env.OWNER_BACKUP_DUMP_APPROVAL !== "YES" || process.env.OWNER_BACKUP_UPLOAD_APPROVAL !== "YES") {
    throw new Error("Fail-closed: backup dump and upload approvals are required.");
  }
  return {
    media,
    identity,
    import: imported,
    restore,
    backupDump: "YES" as const,
    backupUpload: "YES" as const,
    entityMerges: "not_authorized" as const,
    providerReplacement: "not_authorized" as const,
    footballCorrections: "not_authorized" as const,
    cleanup: "not_authorized" as const,
    migration: "not_authorized" as const,
  };
}
