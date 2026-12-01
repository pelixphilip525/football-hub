import { createHash } from "node:crypto";
import sharp from "sharp";

export type ImageMetadata = {
  width: number | null;
  height: number | null;
  format: string | null;
  sizeBytes: number;
  sha256: string;
};

export async function extractImageMetadata(
  body: Buffer,
): Promise<ImageMetadata> {
  const sha256 = createHash("sha256").update(body).digest("hex");
  try {
    const image = sharp(body, { failOn: "none" });
    const info = await image.metadata();
    return {
      width: info.width ?? null,
      height: info.height ?? null,
      format: info.format ?? null,
      sizeBytes: body.byteLength,
      sha256,
    };
  } catch {
    return {
      width: null,
      height: null,
      format: null,
      sizeBytes: body.byteLength,
      sha256,
    };
  }
}
