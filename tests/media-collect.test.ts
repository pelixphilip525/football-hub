import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { emptyCheckpoint, planCandidates, recordFailure, retryableIds, selectedCategories } from "../src/lib/media/collection/engine";
import { assertMediaPermission } from "../src/lib/media/collection/permissions";
import { optimizeMediaCategory } from "../src/lib/media/optimize";
import { resolveEntityMedia } from "../src/lib/media/read-models";
import { rememberUpload } from "../src/lib/media/collection/engine";
import { emptyLedger } from "../src/lib/media/budget";

describe("media collector", () => {
  it("fails closed for providers without image permission", () => {
    expect(assertMediaPermission("api_football", "redistribute").allowed).toBe(false);
    expect(assertMediaPermission("football_data", "download").allowed).toBe(false);
    expect(assertMediaPermission("thesportsdb", "display").allowed).toBe(false);
    expect(assertMediaPermission("wikimedia_commons", "download")).toEqual({ allowed: true, mode: "per_file" });
    expect(assertMediaPermission("unknown-source", "display").allowed).toBe(false);
  });

  it("skips completed entities and does not retry permanent failures", () => {
    const checkpoint = recordFailure(emptyCheckpoint(), "players:one", "oversized_or_empty");
    checkpoint.completed.push("players:two");
    expect(planCandidates({ category: "players", entityIds: ["one", "two", "three"], checkpoint })).toEqual(["three"]);
    expect(retryableIds(checkpoint)).toEqual([]);
    expect(retryableIds(recordFailure(emptyCheckpoint(), "players:four", "Request timed out"))).toEqual(["players:four"]);
    expect(selectedCategories("clubs")).toEqual(["clubs"]);
  });

  it("does not upload a duplicate and keeps an object when persistence fails", () => {
    const objects: Array<{ key: string; bytes: number; hash: string }> = [];
    const rows: Array<{ key: string; entityId: string; hash: string }> = [];
    let uploads = 0;
    const deps = {
      hasObject: () => false,
      upload: () => { uploads += 1; },
      persist: () => undefined,
    };
    const first = rememberUpload({ ledger: emptyLedger(), key: "players/a/portrait/abc.webp", bytes: 10, hash: "abc", entityId: "a", objects, rows, deps });
    const second = rememberUpload({ ledger: first.ledger, key: "players/a/portrait/abc.webp", bytes: 10, hash: "abc", entityId: "a", objects, rows, deps });
    expect(first.uploaded).toBe(true);
    expect(second.uploaded).toBe(false);
    expect(uploads).toBe(1);
    const failed = rememberUpload({
      ledger: emptyLedger(),
      key: "players/b/portrait/def.webp",
      bytes: 10,
      hash: "def",
      entityId: "b",
      objects: [],
      rows: [],
      deps: { hasObject: () => false, upload: () => undefined, persist: () => { throw new Error("sql_failed"); } },
    });
    expect(failed.unassociated).toBe(true);
  });

  it("keeps category output inside its maximum edge without upscaling", async () => {
    const bytes = await sharp({ create: { width: 100, height: 40, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    const out = await optimizeMediaCategory({ bytes, category: "club_crest", modificationAllowed: true });
    expect(out.width).toBe(100);
    expect(out.height).toBe(40);
  });

  it("uses a placeholder instead of another entity image", () => {
    const resolved = resolveEntityMedia({ asset: null, kind: "player", initials: "AR" });
    expect(resolved.src).toBeNull();
    expect(resolved.placeholderSrc).toBe("/placeholders/player.svg");
    expect(resolved.usesAnotherEntityAsset).toBe(false);
    expect(resolved.usesCountryFlagAsEmblem).toBe(false);
  });
});
