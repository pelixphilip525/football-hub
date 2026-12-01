import { HeadBucketCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import type { R2BucketKind } from "./buckets";
import { clientForBucket, getBucketName } from "./client";

export type R2HealthResult = {
  kind: R2BucketKind;
  bucket: string;
  ok: boolean;
  message: string;
};

export async function checkR2BucketHealth(
  kind: R2BucketKind,
): Promise<R2HealthResult> {
  const bucket = getBucketName(kind);
  const client = clientForBucket(kind);

  try {
    await client.send(new HeadBucketCommand({ Bucket: bucket }));
    // Lightweight list to confirm list permission without downloading bodies
    await client.send(
      new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 1 }),
    );
    return {
      kind,
      bucket,
      ok: true,
      message: "R2 bucket reachable",
    };
  } catch (error) {
    return {
      kind,
      bucket,
      ok: false,
      message: error instanceof Error ? error.message : "R2 bucket check failed",
    };
  }
}
