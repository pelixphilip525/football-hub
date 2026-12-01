import { getServerEnv } from "@/lib/env";
import type { R2BucketKind } from "./buckets";
import { assertBucketAllowsPublicUrl, assertSafeObjectKey } from "./validation";

/** Build a public URL for media/assets objects when a CDN/base URL is configured. */
export function getPublicObjectUrl(kind: R2BucketKind, key: string): string {
  assertBucketAllowsPublicUrl(kind);
  assertSafeObjectKey(key);

  const env = getServerEnv();
  const base =
    kind === "media" ? env.R2_MEDIA_PUBLIC_URL : env.R2_ASSETS_PUBLIC_URL;

  if (!base) {
    throw new Error(`Public URL base is not configured for ${kind}`);
  }

  return `${base.replace(/\/$/, "")}/${key.replace(/^\//, "")}`;
}
