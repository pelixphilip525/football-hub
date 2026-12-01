import { S3Client } from "@aws-sdk/client-s3";
import { getServerEnv } from "@/lib/env";
import {
  R2_BUCKET_DEFAULTS,
  R2_BUCKET_ENV,
  type R2BucketKind,
} from "./buckets";

let publicClient: S3Client | null = null;
let privateClient: S3Client | null = null;

function resolveEndpoint(): string {
  const env = getServerEnv();
  if (env.R2_ENDPOINT) return env.R2_ENDPOINT;
  if (!env.R2_ACCOUNT_ID) {
    throw new Error("R2_ENDPOINT or R2_ACCOUNT_ID is required");
  }
  return `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
}

/** Primary R2 client (media/assets). */
export function getR2Client(): S3Client {
  if (publicClient) return publicClient;

  const env = getServerEnv();
  if (!env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY) {
    throw new Error("R2 credentials are not configured");
  }

  publicClient = new S3Client({
    region: "auto",
    endpoint: resolveEndpoint(),
    credentials: {
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    },
  });

  return publicClient;
}

/** Prefer scoped private credentials when present. */
export function getR2PrivateClient(): S3Client {
  if (privateClient) return privateClient;

  const env = getServerEnv();
  const accessKeyId =
    env.R2_PRIVATE_ACCESS_KEY_ID ?? env.R2_ACCESS_KEY_ID;
  const secretAccessKey =
    env.R2_PRIVATE_SECRET_ACCESS_KEY ?? env.R2_SECRET_ACCESS_KEY;

  if (!accessKeyId || !secretAccessKey) {
    throw new Error("R2 private credentials are not configured");
  }

  privateClient = new S3Client({
    region: "auto",
    endpoint: resolveEndpoint(),
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });

  return privateClient;
}

export function getBucketName(kind: R2BucketKind): string {
  const env = getServerEnv();
  const fromEnv = process.env[R2_BUCKET_ENV[kind]]?.trim();
  if (fromEnv) return fromEnv;

  switch (kind) {
    case "media":
      return env.R2_MEDIA_BUCKET;
    case "assets":
      return env.R2_ASSETS_BUCKET;
    case "history":
      return env.R2_HISTORY_BUCKET;
    case "backups":
      return env.R2_BACKUP_BUCKET;
    default:
      return R2_BUCKET_DEFAULTS[kind];
  }
}

export function resetR2Clients() {
  publicClient = null;
  privateClient = null;
}

export function clientForBucket(kind: R2BucketKind): S3Client {
  if (kind === "history" || kind === "backups") {
    return getR2PrivateClient();
  }
  return getR2Client();
}
