import { playerPhotographKey, brandingObjectKey } from "../keys";
import { optimizeMediaCategory, type MediaProfileName } from "../optimize";
import { attributionText, decideReuseLicense, stripHtml } from "../policy";
import { classifyPlayerPhotograph } from "../player-resolution";
import { assertSafeObjectKey } from "@/lib/storage/validation";
import { assertOfficialThumbnail, mayRetryMediaFailure, type CommonsImageInfo } from "../thumbnail";
import { entityKey, recordFailure, withinBudget, type CollectionCategory, type CollectionCheckpoint } from "./engine";
import { assertMediaPermission } from "./permissions";

export type CollectItem = {
  category: CollectionCategory;
  entityId: string;
  name: string;
  qid: string | null;
  fileTitle: string | null;
};

export type CollectDeps = {
  imageInfo: (fileTitle: string) => Promise<CommonsImageInfo | null>;
  lookupFile: (qid: string) => Promise<string | null>;
  download: (url: string) => Promise<Buffer>;
  alreadyLinked: (entityId: string) => Promise<boolean>;
  objectExists: (key: string) => Promise<boolean>;
  upload: (key: string, bytes: Buffer, contentType: string) => Promise<void>;
  persist: (row: PersistedMedia) => Promise<void>;
};

export type PersistedMedia = {
  entityId: string;
  category: string;
  role: string;
  key: string;
  hash: string;
  bytes: number;
  width: number | null;
  height: number | null;
  mimeType: string;
  sourceUrl: string;
  license: string;
  attribution: string;
  payload: Record<string, unknown>;
};

const PROFILE: Record<CollectionCategory, MediaProfileName> = {
  competitions: "competition_logo",
  clubs: "club_crest",
  "national-teams": "national_emblem",
  flags: "country_flag",
  players: "player_photo",
  coaches: "coach_photo",
  stadiums: "stadium_photo",
  trophies: "trophy",
  history: "historical_photo",
};

const ROLE: Record<CollectionCategory, string> = {
  competitions: "crest",
  clubs: "crest",
  "national-teams": "emblem",
  flags: "flag",
  players: "portrait",
  coaches: "portrait",
  stadiums: "photo",
  trophies: "trophy",
  history: "photo",
};

export function mediaKey(category: CollectionCategory, entityId: string, hash: string) {
  if (category === "players") return playerPhotographKey({ entityId, contentHash: hash });
  if (category === "competitions") return brandingObjectKey({ entityKind: "competition", entityId, contentHash: hash, extension: "webp" });
  if (category === "clubs") return brandingObjectKey({ entityKind: "club", entityId, contentHash: hash, extension: "webp" });
  if (category === "national-teams") return brandingObjectKey({ entityKind: "national_team", entityId, contentHash: hash, extension: "webp" });
  const folder = category === "flags" ? "countries" : category === "coaches" ? "coaches" : category === "stadiums" ? "stadiums" : category === "trophies" ? "trophies" : "history";
  const role = ROLE[category];
  const key = `${folder}/${entityId}/${role}/${hash}.webp`;
  assertSafeObjectKey(key);
  return key;
}

function spend(checkpoint: CollectionCheckpoint) {
  return { ...checkpoint, ledger: { ...checkpoint.ledger, requests: checkpoint.ledger.requests + 1 } };
}

export async function runCollection(input: {
  items: CollectItem[];
  checkpoint: CollectionCheckpoint;
  limits: { requests: number; uploadBytes: number };
  deps: CollectDeps;
  concurrency?: number;
}) {
  let checkpoint = input.checkpoint;
  const lanes = Math.max(1, input.concurrency ?? 1);
  for (let offset = 0; offset < input.items.length; offset += lanes) {
    const slice = input.items.slice(offset, offset + lanes);
    for (const item of slice) {
      if (!withinBudget(checkpoint, input.limits)) return checkpoint;
      checkpoint = await collectItem(item, checkpoint, input.limits, input.deps);
    }
  }
  return checkpoint;
}

async function collectItem(item: CollectItem, checkpoint: CollectionCheckpoint, limits: { requests: number; uploadBytes: number }, deps: CollectDeps) {
  const id = entityKey(item.category, item.entityId);
  if (checkpoint.completed.includes(id) || checkpoint.permanent.some((row) => row.id === id)) return checkpoint;
  if (await deps.alreadyLinked(item.entityId)) {
    return { ...checkpoint, completed: [...checkpoint.completed, id] };
  }
  const permission = assertMediaPermission("wikimedia_commons", "redistribute");
  if (!permission.allowed) return recordFailure(checkpoint, id, "provider_not_enabled");

  let fileTitle = item.fileTitle;
  let attempts = 0;
  while (attempts < 2) {
    attempts += 1;
    try {
      if (!fileTitle && item.qid) {
        if (!withinBudget(checkpoint, limits)) return checkpoint;
        checkpoint = spend(checkpoint);
        fileTitle = await deps.lookupFile(item.qid);
      }
      if (!fileTitle) return recordFailure(checkpoint, id, "missing_image");
      if (!withinBudget(checkpoint, limits)) return checkpoint;
      checkpoint = spend(checkpoint);
      const info = await deps.imageInfo(fileTitle);
      if (!info?.thumbUrl) return recordFailure(checkpoint, id, "missing_thumbnail");
      const thumb = assertOfficialThumbnail(info.fileTitle, info.thumbUrl);
      const license = decideReuseLicense({ shortName: info.licenseShortName, licenseUrl: info.licenseUrl, author: info.author });
      if (!license.accepted) return recordFailure(checkpoint, id, license.reason);
      if (item.category === "players" || item.category === "coaches") {
        const subject = classifyPlayerPhotograph({ title: info.fileTitle, description: stripHtml(info.description), playerName: item.name });
        if (subject !== "individual_portrait") return recordFailure(checkpoint, id, subject);
      }
      if (!withinBudget(checkpoint, limits)) return checkpoint;
      checkpoint = spend(checkpoint);
      const bytes = await deps.download(thumb.toString());
      const image = await optimizeMediaCategory({ bytes, category: PROFILE[item.category], modificationAllowed: license.modificationAllowed });
      if ((image.width ?? 0) > 1280 || (image.height ?? 0) > 1280) throw new Error("optimized_edge_exceeded");
      const key = mediaKey(item.category, item.entityId, image.optimizedHash);
      if (checkpoint.ledger.uploadBytes + image.bytes.length > limits.uploadBytes) return checkpoint;
      const existed = await deps.objectExists(key);
      if (!existed) {
        await deps.upload(key, image.bytes, image.mimeType);
        checkpoint = { ...checkpoint, ledger: { ...checkpoint.ledger, uploads: checkpoint.ledger.uploads + 1, uploadBytes: checkpoint.ledger.uploadBytes + image.bytes.length } };
      }
      const author = stripHtml(info.author);
      await deps.persist({
        entityId: item.entityId,
        category: PROFILE[item.category],
        role: ROLE[item.category],
        key,
        hash: image.optimizedHash,
        bytes: image.bytes.length,
        width: image.width,
        height: image.height,
        mimeType: image.mimeType,
        sourceUrl: thumb.toString(),
        license: license.license,
        attribution: attributionText({ author, license: license.license, licenseUrl: license.licenseUrl }),
        payload: {
          filePage: `https://commons.wikimedia.org/wiki/${encodeURIComponent(info.fileTitle)}`,
          originalUrl: info.originalUrl,
          originalSha256: null,
          providerSha1: info.providerSha1,
          thumbnailSha256: image.originalHash,
          optimizedHash: image.optimizedHash,
          author,
          licenseUrl: license.licenseUrl,
        },
      });
      return { ...checkpoint, completed: [...checkpoint.completed, id], transient: checkpoint.transient.filter((row) => row.id !== id) };
    } catch (error) {
      const reason = error instanceof Error ? error.message : "request_failed";
      if (attempts < 2 && mayRetryMediaFailure(reason) && withinBudget(checkpoint, limits)) {
        checkpoint = { ...checkpoint, ledger: { ...checkpoint.ledger, retries: checkpoint.ledger.retries + 1 } };
        continue;
      }
      return recordFailure(checkpoint, id, reason);
    }
  }
  return checkpoint;
}
