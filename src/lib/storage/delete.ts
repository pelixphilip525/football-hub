import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import type { R2BucketKind } from "./buckets";
import { clientForBucket, getBucketName } from "./client";
import { assertSafeObjectKey } from "./validation";

export async function deleteObject(kind: R2BucketKind, key: string) {
  assertSafeObjectKey(key);
  const bucket = getBucketName(kind);
  const client = clientForBucket(kind);
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  return { bucket, key, deleted: true as const };
}
