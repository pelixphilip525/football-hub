/**
 * Long-term backup readiness interfaces (Phase 5 foundations).
 * Do not schedule or upload production backups without owner approval.
 */

export type BackupFormat = "pg_dump_custom" | "pg_dump_plain" | "pg_dump_directory";

export type BackupManifest = {
  version: 1;
  createdAt: string;
  source: "neon_primary" | "neon_test_branch" | "other";
  format: BackupFormat;
  compression: "gzip" | "zstd" | "none";
  encrypted: boolean;
  encryptionMethod?: "age" | "gpg" | "none";
  checksumAlgorithm: "sha256";
  checksum: string;
  byteSize: number;
  r2Bucket: "football-hub-backups";
  objectKey: string;
  retentionDays: number;
  neonRestoreWindowNote: string;
  restoreValidated: boolean;
};

export type ArchiveManifest = {
  version: 1;
  dataset: string;
  createdAt: string;
  format: "parquet_compatible" | "jsonl";
  objectKeys: string[];
  checksums: Record<string, string>;
  rowCounts: Record<string, number>;
  r2Bucket: "football-hub-history";
};

export const DEFAULT_BACKUP_RETENTION_DAYS = 90;

export function buildBackupObjectKey(input: {
  at: Date;
  label: string;
  format: BackupFormat;
}): string {
  const y = input.at.toISOString().slice(0, 10);
  const safe = input.label.replace(/[^a-z0-9_-]+/gi, "-").toLowerCase();
  const ext =
    input.format === "pg_dump_plain"
      ? "sql.gz"
      : input.format === "pg_dump_directory"
        ? "dir.tgz"
        : "dump.gz";
  return `postgres/${y}/${safe}.${ext}`;
}

export function estimateBackupStorageCostUsd(input: {
  compressedBytes: number;
  retentionDays: number;
  usdPerGbMonth?: number;
}): number {
  const rate = input.usdPerGbMonth ?? 0.015;
  const gb = input.compressedBytes / (1024 * 1024 * 1024);
  return Number(((gb * rate * input.retentionDays) / 30).toFixed(6));
}

/**
 * Documented restore requirements — implementation of restore is Phase 6+.
 */
export const BACKUP_RESTORE_REQUIREMENTS = [
  "Verified R2 download of manifest + dump",
  "Checksum match before decrypt/decompress",
  "Restore onto isolated Neon branch first",
  "Run db:verify + smoke queries",
  "Never overwrite primary without owner approval",
] as const;
