import type { DataAvailability } from "@/lib/frontend/data-availability";
import type { AcceptedLicense } from "./policy";

export type MediaAssetDto = {
  assetId: string | null;
  entityId: string;
  assetType: "competition_logo" | "club_crest" | "national_emblem" | "player_photo" | "coach_photo" | "stadium_photo" | "country_flag" | "trophy" | "historical_photo";
  publicUrl: string | null;
  width: number | null;
  height: number | null;
  mimeType: string | null;
  availability: DataAvailability;
  attribution: string | null;
  license: AcceptedLicense | null;
  licenseUrl: string | null;
  sourceFilePage: string | null;
  verifiedAt: string | null;
  trademarkNotice: string | null;
};

export function mediaAssetDto(input: {
  assetId: string | null;
  entityId: string;
  assetType: MediaAssetDto["assetType"];
  publicUrl: string | null;
  width: number | null;
  height: number | null;
  mimeType: string | null;
  attribution: string | null;
  license: AcceptedLicense | null;
  licenseUrl: string | null;
  sourceFilePage: string | null;
  verifiedAt: string | null;
  objectVerified: boolean;
  trademarkNotice: string | null;
}): MediaAssetDto {
  const available = Boolean(input.assetId && input.objectVerified && input.publicUrl && input.license);
  return {
    assetId: input.assetId,
    entityId: input.entityId,
    assetType: input.assetType,
    publicUrl: available ? input.publicUrl : null,
    width: input.width,
    height: input.height,
    mimeType: input.mimeType,
    availability: available ? "available" : input.assetId ? "unverified" : "not_collected",
    attribution: available ? input.attribution : null,
    license: available ? input.license : null,
    licenseUrl: available ? input.licenseUrl : null,
    sourceFilePage: available ? input.sourceFilePage : null,
    verifiedAt: input.verifiedAt,
    trademarkNotice: available ? input.trademarkNotice : null,
  };
}

export function playerPhotographDto(input: {
  assetId: string | null;
  entityId: string;
  publicUrl: string | null;
  width: number | null;
  height: number | null;
  mimeType: string | null;
  attribution: string | null;
  license: AcceptedLicense | null;
  licenseUrl: string | null;
  sourceFilePage: string | null;
  verifiedAt: string | null;
  objectVerified: boolean;
  trademarkNotice: string | null;
  initials: string | null;
}) {
  const asset = mediaAssetDto({ ...input, assetType: "player_photo" });
  return {
    ...asset,
    placeholder: placeholderLabel("player", input.initials),
    usesAnotherPlayer: false,
  };
}

export type PlaceholderKind = "competition" | "club" | "national_team" | "player" | "coach" | "stadium" | "flag" | "trophy" | "history";

const PLACEHOLDER_SRC: Record<PlaceholderKind, string> = {
  competition: "/placeholders/competition.svg",
  club: "/placeholders/club.svg",
  national_team: "/placeholders/national-team.svg",
  player: "/placeholders/player.svg",
  coach: "/placeholders/coach.svg",
  stadium: "/placeholders/stadium.svg",
  flag: "/placeholders/flag.svg",
  trophy: "/placeholders/trophy.svg",
  history: "/placeholders/history.svg",
};

export function resolveEntityMedia(input: {
  asset: MediaAssetDto | null;
  kind: PlaceholderKind;
  initials?: string | null;
}) {
  if (input.asset?.availability === "available" && input.asset.publicUrl) {
    return {
      src: input.asset.publicUrl,
      availability: input.asset.availability,
      attribution: input.asset.attribution,
      placeholderSrc: null,
      usesAnotherEntityAsset: false,
      usesCountryFlagAsEmblem: false,
    };
  }
  return {
    src: null,
    availability: input.asset?.availability ?? "not_collected",
    attribution: null,
    placeholderSrc: PLACEHOLDER_SRC[input.kind],
    usesAnotherEntityAsset: false,
    usesCountryFlagAsEmblem: false,
    label: placeholderLabel(input.kind, input.initials ?? null),
  };
}

export function placeholderLabel(kind: PlaceholderKind, initials: string | null) {
  const safe = (initials ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 3).toUpperCase();
  return {
    kind,
    text: safe || kind.slice(0, 1).toUpperCase(),
    officialMark: false,
    usesAnotherEntityAsset: false,
    usesCountryFlagAsEmblem: false,
  };
}
