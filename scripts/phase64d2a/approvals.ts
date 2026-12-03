/** Phase 6.4D.2A approval contracts. Earlier phase tokens are rejected. */

export const APPROVALS = {
  api: {
    env: "OWNER_PHASE64D2A_API_APPROVAL_TOKEN",
    token: "OWNER_PHASE64D2A_API_OK",
  },
  restore: {
    env: "OWNER_PHASE64D2A_RESTORE_APPROVAL_TOKEN",
    token: "OWNER_PHASE64D2A_RESTORE_OK",
  },
} as const;

const FORBIDDEN_REUSE = [
  "OWNER_PHASE64D1F_API_OK",
  "OWNER_PHASE64D1F_IMPORT_OK",
  "OWNER_PHASE64D1F_IDENTITY_OK",
  "OWNER_PHASE64D1_API_OK",
  "OWNER_PHASE64D1_IMPORT_OK",
  "OWNER_PHASE64C_API_OK",
  "OWNER_PHASE64C_IMPORT_OK",
] as const;

export type Phase64d2aApprovalKind = keyof typeof APPROVALS;

export function assertPhase64d2aApproval(kind: Phase64d2aApprovalKind) {
  const spec = APPROVALS[kind];
  const actual = process.env[spec.env]?.trim() ?? null;
  if (actual && (FORBIDDEN_REUSE as readonly string[]).includes(actual)) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: `phase64d2a_${kind}_approval`,
        message: `Fail-closed: do not reuse a previous phase token in ${spec.env}.`,
      }),
    );
  }
  if (actual !== spec.token) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: `phase64d2a_${kind}_approval`,
        message: `Fail-closed: set ${spec.env}=${spec.token}.`,
        receivedPresent: Boolean(actual),
      }),
    );
  }
  return { ok: true as const, kind, expected: spec.token };
}

export function assertAllPhase64d2aApprovals(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const kind of Object.keys(APPROVALS) as Phase64d2aApprovalKind[]) {
    out[kind] = assertPhase64d2aApproval(kind).expected;
  }
  out.productionFootballWrites = "not_authorized";
  out.cleanup = "not_authorized";
  out.nationalTeamImport = "not_authorized";
  out.schemaMigration = "not_authorized";
  return out;
}
