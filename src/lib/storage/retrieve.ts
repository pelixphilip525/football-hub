import {
  GetObjectCommand,
  HeadObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { R2BucketKind } from "./buckets";
import { R2_BUCKET_ACCESS } from "./buckets";
import { clientForBucket, getBucketName } from "./client";
import { assertSafeObjectKey } from "./validation";

export type RetrievedObject = {
  bucket: string;
  key: string;
  body: Buffer;
  contentType?: string;
  contentLength?: number;
};

async function streamToBuffer(
  body: ReadableStream | NodeJS.ReadableStream | Blob | undefined,
): Promise<Buffer> {
  if (!body) return Buffer.alloc(0);

  if (typeof Blob !== "undefined" && body instanceof Blob) {
    return Buffer.from(await body.arrayBuffer());
  }

  // Node.js Readable
  const chunks: Buffer[] = [];
  for await (const chunk of body as AsyncIterable<Uint8Array | Buffer | string>) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export async function retrieveObject(
  kind: R2BucketKind,
  key: string,
): Promise<RetrievedObject> {
  assertSafeObjectKey(key);
  const bucket = getBucketName(kind);
  const client = clientForBucket(kind);

  const result = await client.send(
    new GetObjectCommand({ Bucket: bucket, Key: key }),
  );

  return {
    bucket,
    key,
    body: await streamToBuffer(result.Body as never),
    contentType: result.ContentType,
    contentLength: result.ContentLength,
  };
}

export async function headObject(kind: R2BucketKind, key: string) {
  assertSafeObjectKey(key);
  const bucket = getBucketName(kind);
  const client = clientForBucket(kind);
  return client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
}

/**
 * Private object access via short-lived signed URL.
 * Never used to publish history/backups as public buckets.
 */
export async function getPrivateObjectSignedUrl(
  kind: R2BucketKind,
  key: string,
  expiresInSeconds = 60,
): Promise<string> {
  assertSafeObjectKey(key);
  if (R2_BUCKET_ACCESS[kind] !== "private") {
    throw new Error("Signed private URLs are for private buckets only");
  }

  const bucket = getBucketName(kind);
  const client = clientForBucket(kind);
  const command = new GetObjectCommand({ Bucket: bucket, Key: key });
  return getSignedUrl(client, command, { expiresIn: expiresInSeconds });
}
