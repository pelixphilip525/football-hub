import { createHash } from "node:crypto";
import sharp from "sharp";
import { assertSafeImageBytes } from "./security";

export const OPTIMIZATION_VERSION = "6.5a.1";
const MAX_EDGE = 512;
const MAX_PIXELS = 16_777_216;
const MAX_SOURCE_BYTES = 2_000_000;

export function sha256(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function optimizeBrandingImage(input: {
  bytes: Buffer;
  modificationAllowed: boolean;
}) {
  const kind = assertSafeImageBytes(input.bytes, { maxBytes: MAX_SOURCE_BYTES });
  const originalHash = sha256(input.bytes);
  if (!input.modificationAllowed) {
    if (kind === "gif" || kind === "svg") throw new Error("unmodified_format_not_served");
    return {
      bytes: input.bytes,
      mimeType: kind === "png" ? "image/png" : kind === "jpeg" ? "image/jpeg" : "image/webp",
      extension: kind === "jpeg" ? "jpeg" as const : kind,
      width: null as number | null,
      height: null as number | null,
      originalHash,
      optimizedHash: originalHash,
      modified: false,
    };
  }
  const image = sharp(input.bytes, { failOn: "error", limitInputPixels: MAX_PIXELS, animated: false });
  const meta = await image.metadata();
  if (!meta.width || !meta.height) throw new Error("image_dimensions_missing");
  if (meta.width * meta.height > MAX_PIXELS) throw new Error("decoded_pixels_exceeded");
  const out = await image
    .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 80, alphaQuality: 100 })
    .toBuffer({ resolveWithObject: true });
  return {
    bytes: out.data,
    mimeType: "image/webp",
    extension: "webp" as const,
    width: out.info.width,
    height: out.info.height,
    originalHash,
    optimizedHash: sha256(out.data),
    modified: true,
  };
}
