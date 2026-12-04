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

export const MEDIA_PROFILES = {
  competition_logo: { maxWidth: 256, maxHeight: 256 },
  club_crest: { maxWidth: 256, maxHeight: 256 },
  national_emblem: { maxWidth: 256, maxHeight: 256 },
  country_flag: { maxWidth: 256, maxHeight: 256 },
  player_photo: { maxWidth: 512, maxHeight: 512 },
  coach_photo: { maxWidth: 512, maxHeight: 512 },
  stadium_photo: { maxWidth: 1280, maxHeight: 720 },
  trophy: { maxWidth: 512, maxHeight: 512 },
  award: { maxWidth: 512, maxHeight: 512 },
  historical_photo: { maxWidth: 1280, maxHeight: 1280 },
  historical_branding: { maxWidth: 256, maxHeight: 256 },
} as const;

export type MediaProfileName = keyof typeof MEDIA_PROFILES;

/** Category bounds are maximums. File-size figures are targets, not extra compression. */
export async function optimizeMediaCategory(input: {
  bytes: Buffer;
  category: MediaProfileName;
  modificationAllowed: boolean;
}) {
  const profile = MEDIA_PROFILES[input.category];
  const base = await optimizeBrandingImage({ bytes: input.bytes, modificationAllowed: input.modificationAllowed });
  if (!input.modificationAllowed || !base.modified) return base;
  const image = sharp(base.bytes, { failOn: "error", limitInputPixels: MAX_PIXELS, animated: false });
  const meta = await image.metadata();
  const width = meta.width ?? base.width ?? profile.maxWidth;
  const height = meta.height ?? base.height ?? profile.maxHeight;
  if (width <= profile.maxWidth && height <= profile.maxHeight) return base;
  const out = await image
    .resize({ width: profile.maxWidth, height: profile.maxHeight, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 80, alphaQuality: 100 })
    .toBuffer({ resolveWithObject: true });
  return {
    ...base,
    bytes: out.data,
    width: out.info.width,
    height: out.info.height,
    optimizedHash: sha256(out.data),
    modified: true,
  };
}
