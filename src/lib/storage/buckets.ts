/**
 * Cloudflare R2 bucket responsibilities.
 * History and backups must remain private.
 */

export type R2BucketKind = "media" | "assets" | "history" | "backups";

export const R2_BUCKET_ENV = {
  media: "R2_MEDIA_BUCKET",
  assets: "R2_ASSETS_BUCKET",
  history: "R2_HISTORY_BUCKET",
  backups: "R2_BACKUP_BUCKET",
} as const satisfies Record<R2BucketKind, string>;

export const R2_BUCKET_DEFAULTS = {
  media: "football-hub-media",
  assets: "football-hub-assets",
  history: "football-hub-history",
  backups: "football-hub-backups",
} as const satisfies Record<R2BucketKind, string>;

export const R2_BUCKET_ACCESS = {
  media: "public_optional",
  assets: "public_optional",
  history: "private",
  backups: "private",
} as const satisfies Record<R2BucketKind, "public_optional" | "private">;

export const IMAGE_DEFAULTS = {
  photoQualityWebp: 85,
  featuredPhotoQualityWebp: 92,
  hashAlgorithm: "sha256",
} as const;
