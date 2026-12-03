/** Phase 6.4D.2C.1 approval contracts. Earlier phase tokens are rejected. Cleanup is not included. */

export const APPROVALS = {
  restore: {
    env: "OWNER_PHASE64D2C1_RESTORE_APPROVAL_TOKEN",
    token: "OWNER_PHASE64D2C1_RESTORE_OK",
  },
  audit: {
    env: "OWNER_PHASE64D2C1_AUDIT_APPROVAL_TOKEN",
    token: "OWNER_PHASE64D2C1_AUDIT_OK",
  },
} as const;

const FORBIDDEN_REUSE = [
  "OWNER_PHASE64D2B_API_OK",
  "OWNER_PHASE64D2B_IMPORT_OK",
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

export type Phase64d2c1ApprovalKind = keyof typeof APPROVALS;

export function assertPhase64d2c1Approval(kind: Phase64d2c1ApprovalKind) {
  const spec = APPROVALS[kind];
  const actual = process.env[spec.env]?.trim() ?? null;
  if (actual && (FORBIDDEN_REUSE as readonly string[]).includes(actual)) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: `phase64d2c1_${kind}_approval`,
        message: `Fail-closed: do not reuse a previous phase token in ${spec.env}.`,
      }),
    );
  }
  if (actual !== spec.token) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: `phase64d2c1_${kind}_approval`,
        message: `Fail-closed: set ${spec.env}=${spec.token}.`,
        receivedPresent: Boolean(actual),
      }),
    );
  }
  return { ok: true as const, kind, expected: spec.token };
}

export function assertAllPhase64d2c1Approvals(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const kind of Object.keys(APPROVALS) as Phase64d2c1ApprovalKind[]) {
    out[kind] = assertPhase64d2c1Approval(kind).expected;
  }
  out.productionFootballWrites = "not_authorized";
  out.cleanup = "not_authorized";
  out.copaAmericaImport = "not_authorized";
  out.schemaMigration = "not_authorized";
  return out;
}
