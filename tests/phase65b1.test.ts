import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { optimizeBrandingImage } from "../src/lib/media/optimize";
import { readBoundedBody } from "../src/lib/media/security";
import { assertRedirectTarget } from "../src/lib/media/security";
import {
  assertOfficialThumbnail,
  mayRetryMediaFailure,
  parseCommonsImageInfo,
  retrievalExceedsLimit,
} from "../src/lib/media/thumbnail";
import { planPlayerMapping, reconcilePlayerUpload } from "../src/lib/media/player-resolution";
import { assertPhase65b1Approvals } from "../scripts/phase65b1/approvals";

function streamOf(chunks: Uint8Array[]) {
  let index = 0;
  return {
    getReader() {
      return {
        async read() {
          if (index >= chunks.length) return { done: true as const, value: undefined };
          const value = chunks[index];
          index += 1;
          return { done: false as const, value };
        },
        async cancel() {
          index = chunks.length;
        },
        releaseLock() {
          return undefined;
        },
      };
    },
  };
}

describe("phase 6.5b.1 thumbnails", () => {
  it("rejects an earlier phase token", () => {
    expect(() => assertPhase65b1Approvals({
      OWNER_PHASE65B1_MEDIA_APPROVAL_TOKEN: "OWNER_PHASE65B_MEDIA_OK",
      OWNER_PHASE65B1_IDENTITY_APPROVAL_TOKEN: "OWNER_PHASE65B1_IDENTITY_OK",
      OWNER_PHASE65B1_IMPORT_APPROVAL_TOKEN: "OWNER_PHASE65B1_IMPORT_OK",
      OWNER_PHASE65B1_RESTORE_APPROVAL_TOKEN: "OWNER_PHASE65B1_RESTORE_OK",
      OWNER_BACKUP_DUMP_APPROVAL: "YES",
      OWNER_BACKUP_UPLOAD_APPROVAL: "YES",
    })).toThrow(/previous phase token/);
  });

  it("parses official thumbnail metadata without treating the provider checksum as our original hash", () => {
    const parsed = parseCommonsImageInfo({
      title: "File:Player.jpg",
      imageinfo: [{
        url: "https://upload.wikimedia.org/wikipedia/commons/a/a1/Player.jpg",
        thumburl: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Player.jpg/512px-Player.jpg",
        thumbwidth: 512,
        thumbheight: 340,
        width: 4000,
        height: 2656,
        size: 3_000_000,
        sha1: "abc123",
        extmetadata: { LicenseShortName: { value: "CC BY-SA 4.0" }, Artist: { value: "Author" } },
      }],
    });
    expect(parsed?.thumbUrl).toContain("/thumb/");
    expect(parsed?.providerSha1).toBe("abc123");
    expect(parsed).not.toHaveProperty("originalSha256");
    expect(parseCommonsImageInfo({ title: "File:Player.jpg", imageinfo: [{ url: "https://upload.wikimedia.org/a.jpg" }] })?.thumbUrl).toBeNull();
  });

  it("accepts only an official thumbnail for the same file and rejects a bad host", () => {
    const thumb = "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Player.jpg/512px-Player.jpg";
    expect(assertOfficialThumbnail("File:Player.jpg", thumb).hostname).toBe("upload.wikimedia.org");
    const officialThumb = "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a1/Player.jpg/512px-Player.jpg";
    expect(assertOfficialThumbnail("File:Player.jpg", officialThumb).hostname).toBe("thumb.wikimedia.org");
    expect(() => assertOfficialThumbnail("File:Player.jpg", "https://example.com/thumb/Player.jpg")).toThrow(/unapproved_host/);
    expect(assertOfficialThumbnail("File:Player.jpg", "https://upload.wikimedia.org/wikipedia/commons/a/a1/Player.jpg").hostname).toBe("upload.wikimedia.org");
    expect(() => assertOfficialThumbnail("File:Player.jpg", "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a1/Other.jpg/512px-Other.jpg")).toThrow(/thumbnail_file_mismatch/);
    expect(() => assertOfficialThumbnail("File:Other.jpg", thumb)).toThrow(/thumbnail_file_mismatch/);
  });

  it("enforces the streamed byte limit when content length is missing or too small", async () => {
    const bytes = await readBoundedBody(streamOf([new Uint8Array(40), new Uint8Array(40)]), 100);
    expect(bytes.length).toBe(80);
    await expect(readBoundedBody(streamOf([new Uint8Array(80), new Uint8Array(80)]), 100)).rejects.toThrow(/oversized_or_empty/);
    expect(retrievalExceedsLimit(null, 2_000_001)).toBe(true);
    expect(retrievalExceedsLimit(100, 2_000_001)).toBe(true);
    expect(retrievalExceedsLimit(2_000_001, 10)).toBe(true);
  });

  it("rejects a private redirect and does not retry a permanent size or subject failure", () => {
    expect(() => assertRedirectTarget("http://127.0.0.1/secret.jpg", new URL("https://upload.wikimedia.org/a.jpg"))).toThrow(/unsafe_url/);
    expect(mayRetryMediaFailure("oversized_or_empty")).toBe(false);
    expect(mayRetryMediaFailure("subject_unresolved")).toBe(false);
    expect(mayRetryMediaFailure("Request timed out")).toBe(true);
  });

  it("keeps an optimized photograph inside 512 pixels without upscaling a small image", async () => {
    const large = await sharp({ create: { width: 1200, height: 800, channels: 3, background: "red" } }).png().toBuffer();
    const small = await sharp({ create: { width: 120, height: 80, channels: 3, background: "red" } }).png().toBuffer();
    const largeOut = await optimizeBrandingImage({ bytes: large, modificationAllowed: true });
    const smallOut = await optimizeBrandingImage({ bytes: small, modificationAllowed: true });
    expect(largeOut.width).toBeLessThanOrEqual(512);
    expect(largeOut.height).toBeLessThanOrEqual(512);
    expect(smallOut.width).toBe(120);
    expect(smallOut.height).toBe(80);
  });

  it("replays an existing mapping and keeps an uploaded object when the database write fails", () => {
    const decision = {
      entityId: "2c772c12-0b6c-4e89-bec1-cff52fbec9ef",
      status: "verified_composite" as const,
      proposedQid: "Q33297140",
      method: "name_dob_corroboration" as const,
      matching: [],
      contradictory: [],
      missing: [],
      evidenceUrls: [],
      revision: null,
      explanation: "already stored",
    };
    expect(planPlayerMapping({
      decision,
      existing: [{ providerCode: "wikidata", entityKind: "player", externalId: "Q33297140", canonicalEntityId: decision.entityId }],
    }).action).toBe("replay");
    expect(reconcilePlayerUpload({
      uploaded: true,
      persisted: false,
      key: "players/example/portrait/abc.webp",
      hash: "abc",
    })).toEqual({ status: "unassociated", deleteObject: false, key: "players/example/portrait/abc.webp", hash: "abc" });
  });
});
