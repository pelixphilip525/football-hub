/** Phase 6.4E audit approval. Earlier phase tokens are rejected. */

const ENV = "OWNER_PHASE64E_AUDIT_APPROVAL_TOKEN";
const TOKEN = "OWNER_PHASE64E_AUDIT_OK";
const FORBIDDEN = [
  "OWNER_PHASE64D3A_API_OK",
  "OWNER_PHASE64D3A_RESTORE_OK",
  "OWNER_PHASE64D2C2_API_OK",
  "OWNER_PHASE64D2C2_IMPORT_OK",
  "OWNER_PHASE64D2C1R_RESTORE_OK",
];

export function assertPhase64eAuditApproval() {
  const actual = process.env[ENV]?.trim() ?? null;
  if (actual && FORBIDDEN.includes(actual)) {
    throw new Error(`Fail-closed: do not reuse a previous phase token in ${ENV}.`);
  }
  if (actual !== TOKEN) throw new Error(`Fail-closed: set ${ENV}=${TOKEN}.`);
  return {
    audit: TOKEN,
    productionFootballWrites: "not_authorized" as const,
    statisticsMaterialization: "not_authorized" as const,
    corrections: "not_authorized" as const,
    cleanup: "not_authorized" as const,
    newRestore: "not_authorized" as const,
    migration: "not_authorized" as const,
    providerRequests: "not_authorized" as const,
  };
}
