/**
 * Phase 6.2 owner approval contracts.
 * Exact expected token values — do not weaken or accept Phase 6.1 tokens.
 */
export const OWNER_PHASE62_HISTORICAL_TOKEN = "OWNER_PHASE62_HISTORICAL_OK";
export const OWNER_PHASE62_API_TOKEN = "OWNER_PHASE62_API_OK";
export const OWNER_PHASE62_IMPORT_TOKEN = "OWNER_PHASE62_IMPORT_OK";

/** Env var names holding the owner-supplied tokens. */
export const OWNER_PHASE62_HISTORICAL_ENV = "OWNER_PHASE62_HISTORICAL_APPROVAL_TOKEN";
export const OWNER_PHASE62_API_ENV = "OWNER_PHASE62_API_APPROVAL_TOKEN";
export const OWNER_PHASE62_IMPORT_ENV = "OWNER_PHASE62_IMPORT_APPROVAL_TOKEN";

export type Phase62ApprovalKind = "historical" | "api" | "import";

export function assertPhase62Approval(kind: Phase62ApprovalKind): {
  ok: true;
  kind: Phase62ApprovalKind;
  expected: string;
} {
  const envName =
    kind === "historical"
      ? OWNER_PHASE62_HISTORICAL_ENV
      : kind === "api"
        ? OWNER_PHASE62_API_ENV
        : OWNER_PHASE62_IMPORT_ENV;
  const expected =
    kind === "historical"
      ? OWNER_PHASE62_HISTORICAL_TOKEN
      : kind === "api"
        ? OWNER_PHASE62_API_TOKEN
        : OWNER_PHASE62_IMPORT_TOKEN;
  const actual = process.env[envName]?.trim() ?? null;
  if (actual !== expected) {
    throw new Error(
      JSON.stringify({
        ok: false,
        gate: `phase62_${kind}_approval`,
        envVar: envName,
        expectedToken: expected,
        message: `Fail-closed: set ${envName}=${expected}. Do not reuse OWNER_IMPORT_OK.`,
        receivedPresent: Boolean(actual),
        rejectedLegacyToken:
          process.env.OWNER_IMPORT_APPROVAL_TOKEN === "OWNER_IMPORT_OK"
            ? "OWNER_IMPORT_OK is not accepted for Phase 6.2"
            : null,
      }),
    );
  }
  return { ok: true, kind, expected };
}
