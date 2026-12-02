/**
 * Phase 6.3B owner approval contracts.
 * Do not accept Phase 6.1/6.2 tokens.
 */
export const OWNER_PHASE63B_API_TOKEN = "OWNER_PHASE63B_API_OK";
export const OWNER_PHASE63B_IMPORT_TOKEN = "OWNER_PHASE63B_IMPORT_OK";

export const OWNER_PHASE63B_API_ENV = "OWNER_PHASE63B_API_APPROVAL_TOKEN";
export const OWNER_PHASE63B_IMPORT_ENV = "OWNER_PHASE63B_IMPORT_APPROVAL_TOKEN";

export type Phase63bApprovalKind = "api" | "import";

export function assertPhase63bApproval(kind: Phase63bApprovalKind): {
  ok: true;
  kind: Phase63bApprovalKind;
  expected: string;
} {
  const envName = kind === "api" ? OWNER_PHASE63B_API_ENV : OWNER_PHASE63B_IMPORT_ENV;
  const expected = kind === "api" ? OWNER_PHASE63B_API_TOKEN : OWNER_PHASE63B_IMPORT_TOKEN;
  const actual = process.env[envName]?.trim() ?? null;
  if (actual !== expected) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: `phase63b_${kind}_approval`,
        envVar: envName,
        expectedToken: expected,
        message: `Fail-closed: set ${envName}=${expected}. Do not reuse Phase 6.1/6.2 tokens.`,
        receivedPresent: Boolean(actual),
        rejectedLegacyTokens: [
          process.env.OWNER_IMPORT_APPROVAL_TOKEN === "OWNER_IMPORT_OK"
            ? "OWNER_IMPORT_OK"
            : null,
          process.env.OWNER_PHASE62_IMPORT_APPROVAL_TOKEN === "OWNER_PHASE62_IMPORT_OK"
            ? "OWNER_PHASE62_IMPORT_OK"
            : null,
          process.env.OWNER_PHASE62_API_APPROVAL_TOKEN === "OWNER_PHASE62_API_OK"
            ? "OWNER_PHASE62_API_OK"
            : null,
        ].filter(Boolean),
      }),
    );
  }
  return { ok: true, kind, expected };
}
