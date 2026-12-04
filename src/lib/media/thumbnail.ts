/**
 * Official Wikimedia thumbnail selection.
 * A guessed upload URL is not a thumbnail, and a thumbnail hash is not the original file hash.
 */
import { assertApprovedImageUrl } from "./security";

export const THUMBNAIL_EDGE = 512;
export const MAX_RETRIEVAL_BYTES = 2_000_000;

const PERMANENT_FAILURES = new Set([
  "oversized_or_empty",
  "subject_unresolved",
  "not_an_individual_portrait",
  "restricted_or_unlicensed",
  "restricted_usage_terms",
  "unsupported_or_unknown_license",
  "unknown_license",
  "unapproved_host",
  "malicious_svg",
  "invalid_signature",
  "unsafe_url",
  "unsafe_redirect",
  "missing_image",
  "missing_thumbnail",
  "provider_not_enabled",
  "required_attribution_missing",
  "license_url_missing",
  "optimized_edge_exceeded",
]);

export function mayRetryMediaFailure(reason: string) {
  return !PERMANENT_FAILURES.has(reason);
}

export type CommonsImageInfo = {
  fileTitle: string;
  originalUrl: string | null;
  originalWidth: number | null;
  originalHeight: number | null;
  originalBytes: number | null;
  providerSha1: string | null;
  thumbUrl: string | null;
  thumbWidth: number | null;
  thumbHeight: number | null;
  description: string | null;
  objectName: string | null;
  licenseShortName: string | null;
  licenseUrl: string | null;
  author: string | null;
};

function numberOrNull(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function parseCommonsImageInfo(page: {
  title?: string;
  imageinfo?: Array<Record<string, unknown>>;
} | null): CommonsImageInfo | null {
  const info = page?.imageinfo?.[0];
  if (!page?.title || !info) return null;
  const metadata = (info.extmetadata ?? {}) as Record<string, { value?: string }>;
  return {
    fileTitle: page.title,
    originalUrl: typeof info.url === "string" ? info.url : null,
    originalWidth: numberOrNull(info.width),
    originalHeight: numberOrNull(info.height),
    originalBytes: numberOrNull(info.size),
    providerSha1: typeof info.sha1 === "string" ? info.sha1 : null,
    thumbUrl: typeof info.thumburl === "string" ? info.thumburl : null,
    thumbWidth: numberOrNull(info.thumbwidth),
    thumbHeight: numberOrNull(info.thumbheight),
    description: metadata.ImageDescription?.value ?? null,
    objectName: metadata.ObjectName?.value ?? null,
    licenseShortName: metadata.LicenseShortName?.value ?? null,
    licenseUrl: metadata.LicenseUrl?.value ?? null,
    author: metadata.Artist?.value ?? null,
  };
}

export function assertOfficialThumbnail(fileTitle: string, thumbUrl: string) {
  const url = assertApprovedImageUrl(thumbUrl);
  const fileName = fileTitle.replace(/^File:/i, "").replace(/ /g, "_").normalize("NFC");
  const path = decodeURIComponent(url.pathname).replace(/ /g, "_").normalize("NFC");
  if (!fileName || !path.includes(fileName)) throw new Error("thumbnail_file_mismatch");
  return url;
}

export function retrievalExceedsLimit(contentLength: number | null, streamedBytes: number) {
  if (contentLength !== null && contentLength > MAX_RETRIEVAL_BYTES) return true;
  return streamedBytes > MAX_RETRIEVAL_BYTES;
}
