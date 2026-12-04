import type { AcceptedLicense } from "@/lib/media/policy";
import { mediaAssetDto, type MediaAssetDto } from "@/lib/media/read-models";

const ACCEPTED = new Set<AcceptedLicense>(["CC0", "CC-BY", "CC-BY-SA", "public_domain"]);

export function isMediaAssetId(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function isAcceptedStoredLicense(value: string | null): value is AcceptedLicense {
  return value != null && ACCEPTED.has(value as AcceptedLicense);
}

export function verifiedAssetPath(assetId: string) {
  return `/media/assets/${assetId}`;
}

export function storedMediaAsset(input: {
  entityId: string;
  assetId: string | null;
  assetType: MediaAssetDto["assetType"];
  license: string | null;
  attribution: string | null;
  contentHash: string | null;
  mimeType: string | null;
  width: number | null;
  height: number | null;
  verifiedAt: Date | string | null;
}): MediaAssetDto | null {
  if (!input.assetId || !input.contentHash || !isAcceptedStoredLicense(input.license)) return null;
  if (!input.mimeType?.startsWith("image/")) return null;
  const verifiedAt = input.verifiedAt instanceof Date ? input.verifiedAt.toISOString() : input.verifiedAt;
  return mediaAssetDto({
    assetId: input.assetId,
    entityId: input.entityId,
    assetType: input.assetType,
    publicUrl: verifiedAssetPath(input.assetId),
    width: input.width,
    height: input.height,
    mimeType: input.mimeType,
    attribution: input.attribution,
    license: input.license,
    licenseUrl: null,
    sourceFilePage: null,
    verifiedAt,
    objectVerified: true,
    trademarkNotice: null,
  });
}
