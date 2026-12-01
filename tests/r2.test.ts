import { describe, expect, it } from "vitest";
import { hasR2Config } from "@/lib/env";
import {
  assertAllowedContentType,
  assertSafeObjectKey,
  assertUploadSize,
  checkR2BucketHealth,
  deleteObject,
  getPrivateObjectSignedUrl,
  getR2Client,
  retrieveObject,
  uploadObject,
} from "@/lib/storage";
import { resetServerEnvCache } from "@/lib/env";

const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

describe("r2 validation helpers", () => {
  it("validates content types, keys, and sizes", () => {
    resetServerEnvCache();
    expect(assertAllowedContentType("image/png")).toBe("image/png");
    expect(() => assertAllowedContentType("application/pdf")).toThrow();
    expect(() => assertSafeObjectKey("../secret")).toThrow();
    expect(() => assertSafeObjectKey("ok/path-file_01.png")).not.toThrow();
    expect(() => assertUploadSize(TINY_PNG.byteLength)).not.toThrow();
  });
});

describe("r2 connectivity and object IO", () => {
  it("initializes S3 client when configured", () => {
    if (!hasR2Config()) {
      console.warn("SKIP R2 client init — credentials missing");
      return;
    }
    expect(getR2Client()).toBeTruthy();
  });

  it("checks bucket connectivity when configured", async () => {
    if (!hasR2Config()) {
      console.warn("SKIP R2 bucket health — credentials missing");
      return;
    }
    const media = await checkR2BucketHealth("media");
    expect(media.ok).toBe(true);
  });

  it("uploads and retrieves a tiny test image when configured", async () => {
    if (!hasR2Config()) {
      console.warn("SKIP R2 upload/retrieve — credentials missing");
      return;
    }

    const key = `phase2-tests/${Date.now()}-pixel.png`;
    const uploaded = await uploadObject({
      kind: "media",
      key,
      body: TINY_PNG,
      contentType: "image/png",
    });
    expect(uploaded.key).toBe(key);
    expect(uploaded.metadata.sha256).toHaveLength(64);

    const retrieved = await retrieveObject("media", key);
    expect(retrieved.body.equals(TINY_PNG)).toBe(true);

    await deleteObject("media", key);
  });

  it("can create a private signed URL for history bucket when configured", async () => {
    if (!hasR2Config()) {
      console.warn("SKIP R2 private access — credentials missing");
      return;
    }

    const key = `phase2-tests/${Date.now()}-private.png`;
    await uploadObject({
      kind: "history",
      key,
      body: TINY_PNG,
      contentType: "image/png",
    });

    const signed = await getPrivateObjectSignedUrl("history", key, 30);
    expect(signed.startsWith("http")).toBe(true);

    await deleteObject("history", key);
  });
});
