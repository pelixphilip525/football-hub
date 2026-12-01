/**
 * Private R2 backup object I/O — not image-validated; backups stay private.
 */
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { clientForBucket, getBucketName } from "./client";
import { retrieveObject, headObject } from "./retrieve";
import { assertSafeObjectKey } from "./validation";
import { R2_BUCKET_ACCESS } from "./buckets";

export async function uploadBackupObject(input: {
  key: string;
  body: Buffer;
  contentType?: string;
  sha256: string;
  metadata?: Record<string, string>;
}): Promise<{ bucket: string; key: string; etag?: string; byteSize: number }> {
  if (R2_BUCKET_ACCESS.backups !== "private") {
    throw new Error("Backup bucket must remain private");
  }
  assertSafeObjectKey(input.key);
  if (input.body.byteLength <= 0) {
    throw new Error("Empty backup upload rejected");
  }
  const bucket = getBucketName("backups");
  const client = clientForBucket("backups");
  const result = await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: input.key,
      Body: input.body,
      ContentType: input.contentType ?? "application/octet-stream",
      CacheControl: "private, no-store",
      Metadata: {
        sha256: input.sha256,
        ...(input.metadata ?? {}),
      },
    }),
  );
  return {
    bucket,
    key: input.key,
    etag: result.ETag,
    byteSize: input.body.byteLength,
  };
}

export async function downloadBackupObject(key: string) {
  assertSafeObjectKey(key);
  return retrieveObject("backups", key);
}

export async function headBackupObject(key: string) {
  return headObject("backups", key);
}

export function assertBackupsBucketPrivate(): void {
  if (R2_BUCKET_ACCESS.backups !== "private") {
    throw new Error("football-hub-backups must remain private");
  }
}
