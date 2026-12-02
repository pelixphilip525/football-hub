/**
 * Phase 6.3C.3B approval contracts.
 * Do not reuse Phase 6.3C.3A tokens.
 */
export const APPROVALS = {
  api: {
    env: "OWNER_PHASE63C3B_API_APPROVAL_TOKEN",
    token: "OWNER_PHASE63C3B_API_OK",
  },
  import: {
    env: "OWNER_PHASE63C3B_IMPORT_APPROVAL_TOKEN",
    token: "OWNER_PHASE63C3B_IMPORT_OK",
  },
} as const;

export type Phase63c3bApprovalKind = keyof typeof APPROVALS;

export function assertPhase63c3bApproval(kind: Phase63c3bApprovalKind): {
  ok: true;
  kind: Phase63c3bApprovalKind;
  expected: string;
  envVar: string;
} {
  const spec = APPROVALS[kind];
  const actual = process.env[spec.env]?.trim() ?? null;
  if (actual !== spec.token) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: `phase63c3b_${kind}_approval`,
        envVar: spec.env,
        expectedToken: spec.token,
        message: `Fail-closed: set ${spec.env}=${spec.token}. Do not reuse Phase 6.3C.3A tokens.`,
        receivedPresent: Boolean(actual),
        rejectedLegacy: [
          process.env.OWNER_PHASE63C3_API_APPROVAL_TOKEN === "OWNER_PHASE63C3_API_OK"
            ? "OWNER_PHASE63C3_API_OK"
            : null,
          process.env.OWNER_PHASE63C3_IMPORT_APPROVAL_TOKEN === "OWNER_PHASE63C3_IMPORT_OK"
            ? "OWNER_PHASE63C3_IMPORT_OK"
            : null,
        ].filter(Boolean),
      }),
    );
  }
  return { ok: true, kind, expected: spec.token, envVar: spec.env };
}

export function assertAllPhase63c3bApprovals(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const kind of Object.keys(APPROVALS) as Phase63c3bApprovalKind[]) {
    out[kind] = assertPhase63c3bApproval(kind).expected;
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
