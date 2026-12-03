/** Phase 6.4D.2B approval contracts. Earlier phase tokens are rejected. */

export const APPROVALS = {
  api: {
    env: "OWNER_PHASE64D2B_API_APPROVAL_TOKEN",
    token: "OWNER_PHASE64D2B_API_OK",
  },
  import: {
    env: "OWNER_PHASE64D2B_IMPORT_APPROVAL_TOKEN",
    token: "OWNER_PHASE64D2B_IMPORT_OK",
  },
} as const;

const FORBIDDEN_REUSE = [
  "OWNER_PHASE64D2A_API_OK",
  "OWNER_PHASE64D2A_RESTORE_OK",
  "OWNER_PHASE64D1F_API_OK",
  "OWNER_PHASE64D1F_IMPORT_OK",
  "OWNER_PHASE64D1F_IDENTITY_OK",
  "OWNER_PHASE64D1_API_OK",
  "OWNER_PHASE64D1_IMPORT_OK",
  "OWNER_PHASE64C_API_OK",
  "OWNER_PHASE64C_IMPORT_OK",
] as const;

export type Phase64d2bApprovalKind = keyof typeof APPROVALS;

export function assertPhase64d2bApproval(kind: Phase64d2bApprovalKind) {
  const spec = APPROVALS[kind];
  const actual = process.env[spec.env]?.trim() ?? null;
  if (actual && (FORBIDDEN_REUSE as readonly string[]).includes(actual)) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: `phase64d2b_${kind}_approval`,
        message: `Fail-closed: do not reuse a previous phase token in ${spec.env}.`,
      }),
    );
  }
  if (actual !== spec.token) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: `phase64d2b_${kind}_approval`,
        message: `Fail-closed: set ${spec.env}=${spec.token}.`,
        receivedPresent: Boolean(actual),
      }),
    );
  }
  return { ok: true as const, kind, expected: spec.token };
}

export function assertBackupApprovals() {
  if (process.env.OWNER_BACKUP_DUMP_APPROVAL?.trim() !== "YES") {
    throw new Error("Fail-closed: OWNER_BACKUP_DUMP_APPROVAL=YES is required.");
  }
  if (process.env.OWNER_BACKUP_UPLOAD_APPROVAL?.trim() !== "YES") {
    throw new Error("Fail-closed: OWNER_BACKUP_UPLOAD_APPROVAL=YES is required.");
  }
  return { dump: "YES", upload: "YES" };
}

export function assertAllPhase64d2bApprovals() {
  return {
    api: assertPhase64d2bApproval("api").expected,
    import: assertPhase64d2bApproval("import").expected,
    ...assertBackupApprovals(),
    cleanup: "not_authorized",
    schemaMigration: "not_authorized",
  };
}
