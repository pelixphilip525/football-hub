import { COLLECTION_CATEGORIES, emptyCheckpoint, planCandidates } from "@/lib/media/collection/engine";
import { PROVIDER_PERMISSIONS } from "@/lib/media/collection/permissions";
import { isAcceptedStoredLicense, verifiedAssetPath } from "@/lib/media/delivery";

export const MEDIA_CATEGORIES = [
  "club_crest",
  "competition_logo",
  "national_emblem",
  "player_portrait",
  "coach_portrait",
  "stadium_photo",
  "country_flag",
  "trophy",
  "historical_photo",
] as const;

export function mediaPage(page: number) {
  const safe = Number.isInteger(page) && page >= 1 && page <= 200 ? page : 1;
  return { page: safe, limit: 24, offset: (safe - 1) * 24 };
}

export function publicSource(url: string | null) {
  if (!url) return null;
  if (/key=|token|secret|signature|x-amz|postgres:\/\//i.test(url)) return "[redacted]";
  return url;
}

export function assetPresentation(input: {
  id: string;
  category: string;
  license: string | null;
  attribution: string | null;
  contentHash: string | null;
  mimeType: string | null;
  byteSize: number | null;
  width: number | null;
  height: number | null;
  verifiedAt: string | null;
  sourceUrl: string | null;
  sourceProvider: string | null;
  author?: string | null;
  licenseUrl?: string | null;
}) {
  const accepted = isAcceptedStoredLicense(input.license) && Boolean(input.contentHash) && Boolean(input.mimeType?.startsWith("image/"));
  const missingAttribution = !input.attribution?.trim() || !input.license?.trim();
  return {
    id: input.id,
    category: input.category,
    license: input.license,
    attribution: input.attribution,
    checksum: input.contentHash ? "stored" : "missing",
    mimeType: input.mimeType,
    byteSize: input.byteSize,
    width: input.width,
    height: input.height,
    verifiedAt: input.verifiedAt,
    source: publicSource(input.sourceUrl),
    provider: input.sourceProvider,
    author: input.author && /secret|password|token|api[_-]?key/i.test(input.author) ? "[redacted]" : input.author?.trim() || null,
    licenseUrl: publicSource(input.licenseUrl ?? null),
    preview: accepted ? verifiedAssetPath(input.id) : null,
    state: accepted ? "verified" as const : missingAttribution ? "rejected" as const : "unverified" as const,
  };
}

export function mediaCollectionPlan(kind: string) {
  const kinds = ["missing_media", "identity_discovery", "approved_enrichment", "asset_refresh", "failed_retry", "checkpoint_resume", "inventory_verification"];
  if (!kinds.includes(kind)) return { ok: false as const, error: "That media plan is not supported." };
  const checkpoint = emptyCheckpoint();
  const sample = planCandidates({ category: "players", entityIds: ["a", "b"], checkpoint });
  return {
    ok: true as const,
    kind,
    identityDiscoveryImplemented: false,
    detail: kind === "identity_discovery"
      ? "The collection engine does not discover identities by itself. Player resolution only scores a supplied candidate and rejects a name-only match."
      : "Dry-run plan only. Production media collection is disabled.",
    categories: COLLECTION_CATEGORIES,
    remainingSample: sample.length,
    checkpointStored: false,
    permissions: PROVIDER_PERMISSIONS.map((item) => ({ provider: item.provider, enabled: item.enabled, attribution: item.attribution })),
    requestBudget: 10,
    byteBudget: 1_000_000,
    concurrency: 1,
    storageImpact: "Not measurable until a dry-run records byte counts. No upload is performed.",
    execution: "disabled" as const,
  };
}

export function productionMediaMutation() {
  return { ok: false as const, reason: "production_media_collection_disabled" as const };
}
