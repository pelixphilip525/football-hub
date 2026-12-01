import type { CanonicalMediaMetadata } from "@/lib/ingestion/contracts";
import { nullIfEmpty, nullIfUnknownZero } from "./shared";

type LooseRecord = Record<string, unknown>;

function pickString(value: unknown): string | null {
  return typeof value === "string" ? value : value != null ? String(value) : null;
}

export function normalizeWikimediaImageInfo(
  page: LooseRecord,
  imageInfo: LooseRecord,
): Partial<CanonicalMediaMetadata> {
  const title = nullIfEmpty(pickString(page.title));
  const extMetadata = (imageInfo.extmetadata as LooseRecord | undefined) ?? {};

  return {
    providerCode: "wikimedia_commons",
    externalId: title ?? pickString(page.pageid),
    bucketKind: "media",
    mediaCategory: "image",
    mimeType: pickString(imageInfo.mime),
    byteSize: nullIfUnknownZero(imageInfo.size),
    width: nullIfUnknownZero(imageInfo.width),
    height: nullIfUnknownZero(imageInfo.height),
    sourceUrl: pickString(imageInfo.url),
    license: pickString((extMetadata.LicenseShortName as LooseRecord | undefined)?.value),
    attribution: pickString((extMetadata.Artist as LooseRecord | undefined)?.value),
    sourceProvider: "wikimedia_commons",
  };
}

export function normalizeWikimediaEntityImage(raw: LooseRecord): Partial<CanonicalMediaMetadata> {
  return {
    providerCode: "wikimedia_commons",
    externalId: pickString(raw.pageid) ?? pickString(raw.title),
    bucketKind: "media",
    mediaCategory: pickString(raw.mediatype) ?? "image",
    sourceUrl: pickString(raw.url),
    sourceProvider: "wikimedia_commons",
  };
}