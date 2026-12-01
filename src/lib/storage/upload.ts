import { PutObjectCommand } from "@aws-sdk/client-s3";
import type { R2BucketKind } from "./buckets";
import { clientForBucket, getBucketName } from "./client";
import { extractImageMetadata, type ImageMetadata } from "./metadata";
import {
  assertAllowedContentType,
  assertSafeObjectKey,
  assertUploadSize,
} from "./validation";

export type UploadObjectInput = {
  kind: R2BucketKind;
  key: string;
  body: Buffer;
  contentType: string;
  cacheControl?: string;
};

export type UploadObjectResult = {
  bucket: string;
  key: string;
  etag?: string;
  metadata: ImageMetadata;
};

export async function uploadObject(
  input: UploadObjectInput,
): Promise<UploadObjectResult> {
  assertSafeObjectKey(input.key);
  assertUploadSize(input.body.byteLength);
  const contentType = assertAllowedContentType(input.contentType);
  const metadata = await extractImageMetadata(input.body);

  const bucket = getBucketName(input.kind);
  const client = clientForBucket(input.kind);

  const result = await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: input.key,
      Body: input.body,
      ContentType: contentType,
      CacheControl: input.cacheControl ?? "public, max-age=31536000, immutable",
      Metadata: {
        sha256: metadata.sha256,
        ...(metadata.width ? { width: String(metadata.width) } : {}),
        ...(metadata.height ? { height: String(metadata.height) } : {}),
      },
    }),
  );

  return {
    bucket,
    key: input.key,
    etag: result.ETag,
    metadata,
  };
}
