/**
 * Phase 6.3C.3A approval contracts.
 * Do not reuse Phase 6.3C.2 tokens.
 */
export const APPROVALS = {
  api: {
    env: "OWNER_PHASE63C3_API_APPROVAL_TOKEN",
    token: "OWNER_PHASE63C3_API_OK",
  },
  import: {
    env: "OWNER_PHASE63C3_IMPORT_APPROVAL_TOKEN",
    token: "OWNER_PHASE63C3_IMPORT_OK",
  },
} as const;

export type Phase63c3aApprovalKind = keyof typeof APPROVALS;

export function assertPhase63c3aApproval(kind: Phase63c3aApprovalKind): {
  ok: true;
  kind: Phase63c3aApprovalKind;
  expected: string;
  envVar: string;
} {
  const spec = APPROVALS[kind];
  const actual = process.env[spec.env]?.trim() ?? null;
  if (actual !== spec.token) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: `phase63c3a_${kind}_approval`,
        envVar: spec.env,
        expectedToken: spec.token,
        message: `Fail-closed: set ${spec.env}=${spec.token}. Do not reuse Phase 6.3C.2 tokens.`,
        receivedPresent: Boolean(actual),
        rejectedLegacy: [
          process.env.OWNER_PHASE63C2_API_APPROVAL_TOKEN === "OWNER_PHASE63C2_API_OK"
            ? "OWNER_PHASE63C2_API_OK"
            : null,
          process.env.OWNER_PHASE63C2_IMPORT_APPROVAL_TOKEN === "OWNER_PHASE63C2_IMPORT_OK"
            ? "OWNER_PHASE63C2_IMPORT_OK"
            : null,
        ].filter(Boolean),
      }),
    );
  }
  return { ok: true, kind, expected: spec.token, envVar: spec.env };
}

export function assertAllPhase63c3aApprovals(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const kind of Object.keys(APPROVALS) as Phase63c3aApprovalKind[]) {
    const r = assertPhase63c3aApproval(kind);
    out[kind] = r.expected;
  }
  if (process.env.OWNER_BACKUP_DUMP_APPROVAL !== "YES") {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: "backup_dump_approval",
        expected: "OWNER_BACKUP_DUMP_APPROVAL=YES",
      }),
    );
  }
  if (process.env.OWNER_BACKUP_UPLOAD_APPROVAL !== "YES") {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: "backup_upload_approval",
        expected: "OWNER_BACKUP_UPLOAD_APPROVAL=YES",
      }),
    );
  }
  out.backupDump = "YES";
  out.backupUpload = "YES";
  return out;
}
