/** Phase 6.5B.1 approvals. Earlier tokens are rejected. */

const REQUIRED = [
  ["OWNER_PHASE65B1_MEDIA_APPROVAL_TOKEN", "OWNER_PHASE65B1_MEDIA_OK"],
  ["OWNER_PHASE65B1_IDENTITY_APPROVAL_TOKEN", "OWNER_PHASE65B1_IDENTITY_OK"],
  ["OWNER_PHASE65B1_IMPORT_APPROVAL_TOKEN", "OWNER_PHASE65B1_IMPORT_OK"],
  ["OWNER_PHASE65B1_RESTORE_APPROVAL_TOKEN", "OWNER_PHASE65B1_RESTORE_OK"],
] as const;

const FORBIDDEN = [
  "OWNER_PHASE65B_MEDIA_OK",
  "OWNER_PHASE65B_IDENTITY_OK",
  "OWNER_PHASE65B_IMPORT_OK",
  "OWNER_PHASE65A1_MEDIA_OK",
  "OWNER_PHASE65A1_IDENTITY_OK",
  "OWNER_PHASE65A1_IMPORT_OK",
  "OWNER_PHASE65A1_RESTORE_OK",
  "OWNER_PHASE65A_MEDIA_OK",
  "OWNER_PHASE65A_IMPORT_OK",
];

function readToken(env: Record<string, string | undefined>, name: string, expected: string) {
  const actual = env[name]?.trim() ?? null;
  if (actual && FORBIDDEN.includes(actual)) throw new Error(`Fail-closed: do not reuse a previous phase token in ${name}.`);
  if (actual !== expected) throw new Error(`Fail-closed: set ${name}=${expected}.`);
  return expected;
}

export function assertPhase65b1Approvals(env: Record<string, string | undefined> = process.env) {
  const [media, identity, imported, restore] = REQUIRED.map(([name, expected]) => readToken(env, name, expected));
  if (env.OWNER_BACKUP_DUMP_APPROVAL !== "YES" || env.OWNER_BACKUP_UPLOAD_APPROVAL !== "YES") {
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
    playerCreation: "not_authorized" as const,
    cleanup: "not_authorized" as const,
  };
}
