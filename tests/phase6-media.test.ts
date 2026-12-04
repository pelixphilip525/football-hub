import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { emptyCheckpoint } from "../src/lib/media/collection/engine";
import { assertCollectGates } from "../src/lib/media/collection/gates";
import { runCollection, type CollectDeps } from "../src/lib/media/collection/run";

async function png() {
  return sharp({ create: { width: 32, height: 32, channels: 3, background: "red" } }).png().toBuffer();
}

function deps(overrides: Partial<CollectDeps> = {}): CollectDeps {
  return {
    lookupFile: async () => "File:Player.jpg",
    imageInfo: async () => ({
      fileTitle: "File:Player.jpg",
      originalUrl: "https://upload.wikimedia.org/wikipedia/commons/a/a1/Player.jpg",
      originalWidth: 1000,
      originalHeight: 1000,
      originalBytes: 3_000_000,
      providerSha1: "abc",
      thumbUrl: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/a1/Player.jpg/512px-Player.jpg",
      thumbWidth: 512,
      thumbHeight: 512,
      description: "Alex Morgan",
      objectName: null,
      licenseShortName: "CC BY-SA 4.0",
      licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
      author: "Author",
    }),
    download: png,
    alreadyLinked: async () => false,
    objectExists: async () => false,
    upload: async () => undefined,
    persist: async () => undefined,
    ...overrides,
  };
}

const item = { category: "players" as const, entityId: "2c772c12-0b6c-4e89-bec1-cff52fbec9ef", name: "Alex Morgan", qid: "Q1", fileTitle: "File:Player.jpg" };

describe("phase 6 media collection", () => {
  it("requires every production gate, not only the token", () => {
    expect(assertCollectGates({ token: "OWNER_MEDIA_COLLECT_OK", backupRecoverable: false, capacityAllowed: true, inventoryReconciled: true }).ok).toBe(false);
    expect(assertCollectGates({ token: "OWNER_PHASE65B1_MEDIA_OK", backupRecoverable: true, capacityAllowed: true, inventoryReconciled: true }).blockers).toContain("OWNER_MEDIA_COLLECT_APPROVAL=OWNER_MEDIA_COLLECT_OK");
  });

  it("stores one image, skips it on resume, and keeps the upload if persistence fails", async () => {
    const uploads: string[] = [];
    const rows: string[] = [];
    const first = await runCollection({
      items: [item],
      checkpoint: emptyCheckpoint(),
      limits: { requests: 10, uploadBytes: 1_000_000 },
      deps: deps({
        upload: async (key) => { uploads.push(key); },
        persist: async (row) => { rows.push(row.key); },
      }),
    });
    expect(first.completed).toHaveLength(1);
    expect(uploads).toHaveLength(1);
    const again = await runCollection({
      items: [item],
      checkpoint: first,
      limits: { requests: 10, uploadBytes: 1_000_000 },
      deps: deps({ upload: async () => { throw new Error("duplicate_upload"); } }),
    });
    expect(again.ledger.uploads).toBe(1);
    const failed = await runCollection({
      items: [{ ...item, entityId: "44a11f82-7b6c-41d9-b630-9129f689733b" }],
      checkpoint: emptyCheckpoint(),
      limits: { requests: 10, uploadBytes: 1_000_000 },
      deps: deps({
        upload: async (key) => { uploads.push(key); },
        persist: async () => { throw new Error("sql_failed"); },
      }),
    });
    expect(uploads.length).toBeGreaterThan(1);
    expect(failed.completed).toHaveLength(0);
    expect(failed.transient.some((row) => row.reason === "sql_failed")).toBe(true);
  });

  it("retries a transient thumbnail failure once", async () => {
    let calls = 0;
    const checkpoint = await runCollection({
      items: [item],
      checkpoint: emptyCheckpoint(),
      limits: { requests: 10, uploadBytes: 1_000_000 },
      deps: deps({
        imageInfo: async () => {
          calls += 1;
          if (calls === 1) throw new Error("Request timed out");
          return deps().imageInfo("File:Player.jpg");
        },
      }),
    });
    expect(calls).toBe(2);
    expect(checkpoint.ledger.retries).toBe(1);
    expect(checkpoint.completed).toHaveLength(1);
  });
});
