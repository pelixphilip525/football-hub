/**
 * Phase 6.3C.2 / 6.3C.1 correction approval contracts.
 * Exact env vars from Phase 6.3C.1 planning evidence.
 */
export const APPROVALS = {
  bundesliga: {
    env: "OWNER_PHASE63C1_BUNDESLIGA_CORRECTION_TOKEN",
    token: "OWNER_PHASE63C1_BUNDESLIGA_CORRECTION_OK",
  },
  saudi307: {
    env: "OWNER_PHASE63C1_SAUDI307_CORRECTION_TOKEN",
    token: "OWNER_PHASE63C1_SAUDI307_CORRECTION_OK",
  },
  quotaConfig: {
    env: "OWNER_PHASE63C1_QUOTA_CONFIG_TOKEN",
    token: "OWNER_PHASE63C1_QUOTA_CONFIG_OK",
  },
  api: {
    env: "OWNER_PHASE63C2_API_APPROVAL_TOKEN",
    token: "OWNER_PHASE63C2_API_OK",
  },
  import: {
    env: "OWNER_PHASE63C2_IMPORT_APPROVAL_TOKEN",
    token: "OWNER_PHASE63C2_IMPORT_OK",
  },
} as const;

export type Phase63c2ApprovalKind = keyof typeof APPROVALS;

export function assertPhase63c2Approval(kind: Phase63c2ApprovalKind): {
  ok: true;
  kind: Phase63c2ApprovalKind;
  expected: string;
  envVar: string;
} {
  const spec = APPROVALS[kind];
  const actual = process.env[spec.env]?.trim() ?? null;
  if (actual !== spec.token) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: `phase63c2_${kind}_approval`,
        envVar: spec.env,
        expectedToken: spec.token,
        message: `Fail-closed: set ${spec.env}=${spec.token}. Do not reuse Phase 6.3B tokens.`,
        receivedPresent: Boolean(actual),
        rejectedLegacy: [
          process.env.OWNER_PHASE63B_API_APPROVAL_TOKEN === "OWNER_PHASE63B_API_OK"
            ? "OWNER_PHASE63B_API_OK"
            : null,
          process.env.OWNER_PHASE63B_IMPORT_APPROVAL_TOKEN === "OWNER_PHASE63B_IMPORT_OK"
            ? "OWNER_PHASE63B_IMPORT_OK"
            : null,
        ].filter(Boolean),
      }),
    );
  }
  return { ok: true, kind, expected: spec.token, envVar: spec.env };
}

export function assertAllPhase63c2Approvals(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const kind of Object.keys(APPROVALS) as Phase63c2ApprovalKind[]) {
    const r = assertPhase63c2Approval(kind);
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
