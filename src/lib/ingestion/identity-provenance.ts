/**
 * Application-level identity provenance idempotency.
 * source_provenance has no uniqueness constraint. An identical evidence hash
 * for the same entity, record, and provider is skipped. A different hash or
 * provider is a new observation and is inserted.
 * The advisory lock serializes concurrent identical writes inside their
 * transactions. A database unique index would still be required to make the
 * guarantee crash-safe across sessions that do not take the lock; that index
 * is proposed, not applied.
 */
import { createHash } from "node:crypto";
import type postgres from "postgres";

export type IdentityProvenanceInput = {
  canonicalEntityId: string;
  recordKind: string;
  recordId: string;
  providerCode: string;
  evidence: Record<string, unknown>;
};

export function identityEvidenceHash(evidence: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify(evidence)).digest("hex");
}

export async function insertIdentityProvenance(
  sql: postgres.ISql,
  input: IdentityProvenanceInput,
): Promise<"inserted" | "skipped_identical"> {
  const contentHash = identityEvidenceHash(input.evidence);
  const lockKey = [
    input.canonicalEntityId,
    input.recordKind,
    input.recordId,
    input.providerCode,
    contentHash,
  ].join("|");
  await sql`select pg_advisory_xact_lock(hashtext(${lockKey}))`;
  const existing = await sql`
    select id
    from ingestion.source_provenance
    where canonical_entity_id = ${input.canonicalEntityId}::uuid
      and record_kind = ${input.recordKind}
      and record_id = ${input.recordId}
      and provider_code = ${input.providerCode}
      and content_hash = ${contentHash}
    limit 1
  `;
  if (existing[0]) return "skipped_identical";
  await sql`
    insert into ingestion.source_provenance (
      canonical_entity_id, record_kind, record_id, provider_code, content_hash, payload
    ) values (
      ${input.canonicalEntityId}::uuid,
      ${input.recordKind},
      ${input.recordId},
      ${input.providerCode},
      ${contentHash},
      ${sql.json(input.evidence as never)}
    )
  `;
  return "inserted";
}
