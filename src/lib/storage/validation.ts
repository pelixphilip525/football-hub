import { getServerEnv } from "@/lib/env";
import type { R2BucketKind } from "./buckets";
import { R2_BUCKET_ACCESS } from "./buckets";

export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
  "image/svg+xml",
  "image/gif",
] as const;

export type AllowedImageMime = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

export function assertAllowedContentType(contentType: string) {
  const normalized = contentType.toLowerCase().split(";")[0]?.trim();
  if (
    !ALLOWED_IMAGE_MIME_TYPES.includes(normalized as AllowedImageMime)
  ) {
    throw new Error(`Unsupported content type: ${contentType}`);
  }
  return normalized as AllowedImageMime;
}

export function assertUploadSize(byteLength: number) {
  const max = getServerEnv().R2_MAX_UPLOAD_BYTES;
  if (byteLength <= 0) {
    throw new Error("Empty uploads are not allowed");
  }
  if (byteLength > max) {
    throw new Error(`Upload exceeds max size of ${max} bytes`);
  }
}

export function assertBucketAllowsPublicUrl(kind: R2BucketKind) {
  if (R2_BUCKET_ACCESS[kind] === "private") {
    throw new Error(`Bucket ${kind} must remain private`);
  }
}

export function isSafeObjectKey(key: string) {
  if (!key || key.length > 512) return false;
  if (key.includes("..") || key.startsWith("/") || key.includes("\\")) {
    return false;
  }
  return /^[a-zA-Z0-9/_\-.]+$/.test(key);
}

export function assertSafeObjectKey(key: string) {
  if (!isSafeObjectKey(key)) {
    throw new Error("Invalid object key");
  }
}
