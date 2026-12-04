import { assertSafeObjectKey } from "@/lib/storage/validation";

export type BrandingEntityKind = "competition" | "club" | "national_team";

const PREFIX: Record<BrandingEntityKind, string> = {
  competition: "competitions",
  club: "clubs",
  national_team: "national-teams",
};

const ROLE: Record<BrandingEntityKind, string> = {
  competition: "crest",
  club: "crest",
  national_team: "emblem",
};

export function brandingObjectKey(input: {
  entityKind: BrandingEntityKind;
  entityId: string;
  contentHash: string;
  extension: "webp" | "png" | "jpeg";
}) {
  if (!/^[0-9a-f-]{36}$/i.test(input.entityId)) throw new Error("invalid_entity_id");
  if (!/^[0-9a-f]{64}$/i.test(input.contentHash)) throw new Error("invalid_content_hash");
  const key = `${PREFIX[input.entityKind]}/${input.entityId}/${ROLE[input.entityKind]}/${input.contentHash}.${input.extension}`;
  assertSafeObjectKey(key);
  return key;
}

export function playerPhotographKey(input: { entityId: string; contentHash: string }) {
  if (!/^[0-9a-f-]{36}$/i.test(input.entityId)) throw new Error("invalid_entity_id");
  if (!/^[0-9a-f]{64}$/i.test(input.contentHash)) throw new Error("invalid_content_hash");
  const key = `players/${input.entityId}/portrait/${input.contentHash}.webp`;
  assertSafeObjectKey(key);
  return key;
}
