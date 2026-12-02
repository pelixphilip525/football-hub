/**
 * Player/coach media metadata helpers — no bulk download/upload in Phase 6.3A.
 */
import { createHash } from "node:crypto";

export type MediaMetadataDraft = {
  sourceUrl: string;
  license: string | null;
  attribution: string | null;
  creator: string | null;
  contentHash: string;
  width: number | null;
  height: number | null;
  objectKey: string;
  mediaCategory: "player_portrait" | "coach_portrait" | "other";
};

export function deterministicMediaObjectKey(input: {
  entityKind: "player" | "coach";
  canonicalEntityId: string;
  contentHash: string;
  extension?: string;
}): string {
  const ext = (input.extension ?? "jpg").replace(/^\./, "");
  const short = input.contentHash.slice(0, 16);
  return `${input.entityKind}s/${input.canonicalEntityId}/${short}.${ext}`;
}

export function buildMediaMetadataDraft(input: {
  entityKind: "player" | "coach";
  canonicalEntityId: string;
  sourceUrl: string;
  license?: string | null;
  attribution?: string | null;
  creator?: string | null;
  width?: number | null;
  height?: number | null;
  /** When bytes unavailable, hash the source URL + license for deterministic keying */
  contentBytes?: Buffer | null;
  extension?: string;
}): MediaMetadataDraft {
  const contentHash = input.contentBytes
    ? createHash("sha256").update(input.contentBytes).digest("hex")
    : createHash("sha256")
        .update(
          JSON.stringify({
            sourceUrl: input.sourceUrl,
            license: input.license ?? null,
            entity: input.canonicalEntityId,
          }),
        )
        .digest("hex");

  return {
    sourceUrl: input.sourceUrl,
    license: input.license ?? null,
    attribution: input.attribution ?? null,
    creator: input.creator ?? null,
    contentHash,
    width: input.width ?? null,
    height: input.height ?? null,
    objectKey: deterministicMediaObjectKey({
      entityKind: input.entityKind,
      canonicalEntityId: input.canonicalEntityId,
      contentHash,
      extension: input.extension,
    }),
    mediaCategory: input.entityKind === "player" ? "player_portrait" : "coach_portrait",
  };
}
