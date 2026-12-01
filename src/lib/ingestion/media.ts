/**
 * Media ingestion foundations — metadata only; no bulk download/upload in Phase 5.
 */
import { createHash } from "node:crypto";
import { z } from "zod";

export const mediaLicenseSchema = z.enum([
  "CC0",
  "CC-BY",
  "CC-BY-SA",
  "CC-BY-NC",
  "public_domain",
  "fair_use_metadata_only",
  "unknown",
]);

export type MediaLicense = z.infer<typeof mediaLicenseSchema>;

const REDISTRIBUTABLE = new Set<MediaLicense>([
  "CC0",
  "CC-BY",
  "CC-BY-SA",
  "public_domain",
]);

export type MediaMetadataInput = {
  sourceUrl: string;
  sourceProvider: string;
  license: string;
  attribution?: string | null;
  mimeType?: string | null;
  width?: number | null;
  height?: number | null;
  byteSize?: number | null;
  mediaCategory?: string;
};

export type MediaValidationResult =
  | { ok: true; license: MediaLicense; redistributable: boolean }
  | { ok: false; reason: string };

export function validateMediaLicense(raw: string): MediaValidationResult {
  const parsed = mediaLicenseSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, reason: "unsupported_or_unknown_license" };
  }
  return {
    ok: true,
    license: parsed.data,
    redistributable: REDISTRIBUTABLE.has(parsed.data),
  };
}

export function validateMediaMetadata(input: MediaMetadataInput): {
  valid: boolean;
  errors: string[];
  licenseOk: MediaValidationResult;
} {
  const errors: string[] = [];
  if (!input.sourceUrl?.startsWith("http")) errors.push("invalid_source_url");
  if (input.mimeType && !/^[a-z]+\/[a-z0-9.+\-]+$/i.test(input.mimeType)) {
    errors.push("invalid_mime_type");
  }
  if (input.width != null && input.width <= 0) errors.push("invalid_width");
  if (input.height != null && input.height <= 0) errors.push("invalid_height");
  if (input.byteSize != null && input.byteSize < 0) errors.push("invalid_byte_size");
  const licenseOk = validateMediaLicense(input.license);
  if (!licenseOk.ok) errors.push(licenseOk.reason);
  return { valid: errors.length === 0, errors, licenseOk };
}

export type R2BucketKind = "media" | "assets" | "history" | "backups";

/** Deterministic object key — does not upload. */
export function buildMediaObjectKey(input: {
  bucketKind: R2BucketKind;
  entityKind: string;
  entityId: string;
  role?: string;
  contentHash: string;
  extension: string;
}): string {
  const role = input.role ?? "primary";
  const ext = input.extension.replace(/^\./, "");
  return `${input.bucketKind}/${input.entityKind}/${input.entityId}/${role}/${input.contentHash.slice(0, 16)}.${ext}`;
}

export function hashMediaIdentity(input: {
  sourceUrl: string;
  mimeType?: string | null;
  byteSize?: number | null;
}): string {
  const h = createHash("sha256");
  h.update(input.sourceUrl);
  h.update("|");
  h.update(input.mimeType ?? "");
  h.update("|");
  h.update(String(input.byteSize ?? ""));
  return h.digest("hex");
}
