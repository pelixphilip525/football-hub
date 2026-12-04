import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { assertSqlGrowth, emptyLedger, PHASE65A_LIMITS, reserveRequest, reserveUpload } from "../src/lib/media/budget";
import { resolveBrandingIdentity } from "../src/lib/media/identity";
import { brandingObjectKey } from "../src/lib/media/keys";
import { optimizeBrandingImage } from "../src/lib/media/optimize";
import { attributionText, decideReuseLicense, TRADEMARK_NOTICE } from "../src/lib/media/policy";
import { mediaAssetDto, placeholderLabel } from "../src/lib/media/read-models";
import { assertApprovedImageUrl, assertRedirectTarget, assertSafeImageBytes, MediaRetrievalError } from "../src/lib/media/security";
import { ingestBrandingAsset } from "../src/lib/media/workflow";
import { assertPhase65aApprovals } from "../scripts/phase65a/approvals";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const ENTITY = "11111111-1111-4111-8111-111111111111";

describe("phase 6.5A media policy", () => {
  it("rejects an earlier phase token", () => {
    const key = "OWNER_PHASE65A_MEDIA_APPROVAL_TOKEN";
    const previous = process.env[key];
    process.env[key] = "OWNER_PHASE64E_AUDIT_OK";
    expect(() => assertPhase65aApprovals()).toThrow(/previous phase token/);
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });

  it("accepts CC-BY with attribution and rejects unknown, NC, and missing credit", () => {
    const accepted = decideReuseLicense({
      shortName: "CC BY 4.0",
      licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
      author: "<a>Example Author</a>",
    });
    expect(accepted.accepted).toBe(true);
    if (!accepted.accepted) return;
    expect(accepted.modificationAllowed).toBe(true);
    expect(attributionText({ author: "Example Author", license: accepted.license, licenseUrl: accepted.licenseUrl })).toContain(TRADEMARK_NOTICE);
    expect(decideReuseLicense({ shortName: "", licenseUrl: null, author: null }).accepted).toBe(false);
    expect(decideReuseLicense({ shortName: "CC BY-NC 4.0", licenseUrl: "https://creativecommons.org/licenses/by-nc/4.0/", author: "A" }).accepted).toBe(false);
    expect(decideReuseLicense({ shortName: "CC BY 4.0", licenseUrl: "https://creativecommons.org/licenses/by/4.0/", author: "  " }).accepted).toBe(false);
    const cc0 = decideReuseLicense({ shortName: "CC0", licenseUrl: "http://creativecommons.org/publicdomain/zero/1.0/deed.en", author: null });
    expect(cc0.accepted).toBe(true);
    if (cc0.accepted) expect(cc0.licenseUrl.startsWith("https://creativecommons.org/")).toBe(true);
    expect(decideReuseLicense({ shortName: "CC BY 4.0", licenseUrl: "http://example.com/license", author: "A" }).accepted).toBe(false);
  });

  it("keeps no-derivatives files unmodified and records the trademark notice", () => {
    const decision = decideReuseLicense({
      shortName: "CC BY-ND 4.0",
      licenseUrl: "https://creativecommons.org/licenses/by-nd/4.0/",
      author: "Rights Holder",
    });
    expect(decision.accepted).toBe(true);
    if (!decision.accepted) return;
    expect(decision.modificationAllowed).toBe(false);
    expect(decision.trademarkNotice).toBe(TRADEMARK_NOTICE);
  });

  it("rejects name-only and ambiguous identities", () => {
    const base = {
      candidate: { entityId: ENTITY, entityKind: "club" as const, externalProvider: "football_data", externalId: "57", wikidataId: null, fifaCode: null },
      ambiguous: false,
      archivedCompetition: false,
    };
    expect(resolveBrandingIdentity({ ...base, matchedOn: "display_name" }).accepted).toBe(false);
    expect(resolveBrandingIdentity({ ...base, matchedOn: "external_id", ambiguous: true }).accepted).toBe(false);
    expect(resolveBrandingIdentity({ ...base, matchedOn: "external_id" }).accepted).toBe(true);
    expect(resolveBrandingIdentity({
      ...base,
      matchedOn: "external_id",
      expectedCountry: "DE",
      germanOrAustrian: "AT",
    }).accepted).toBe(false);
  });

  it("rejects unsafe URLs, redirects, SVG, and bad signatures", () => {
    expect(assertApprovedImageUrl("https://upload.wikimedia.org/wikipedia/commons/a/a.png").hostname).toBe("upload.wikimedia.org");
    expect(() => assertApprovedImageUrl("http://upload.wikimedia.org/a.png")).toThrow(MediaRetrievalError);
    expect(() => assertApprovedImageUrl("https://169.254.169.254/latest")).toThrow(MediaRetrievalError);
    expect(() => assertRedirectTarget("https://example.com/logo.png", new URL("https://upload.wikimedia.org/a"))).toThrow(/unapproved_host/);
    expect(() => assertSafeImageBytes(Buffer.from("<svg><script>alert(1)</script></svg>"), { maxBytes: 1000 })).toThrow(/malicious_svg/);
    expect(() => assertSafeImageBytes(Buffer.from("not-an-image"), { maxBytes: 1000 })).toThrow(/invalid_signature/);
    expect(() => assertSafeImageBytes(Buffer.alloc(20), { maxBytes: 10 })).toThrow(/oversized_or_empty/);
    expect(assertSafeImageBytes(PNG, { maxBytes: 1000 })).toBe("png");
  });

  it("preserves aspect ratio and does not upscale", async () => {
    const source = await sharp({
      create: { width: 8, height: 4, channels: 4, background: { r: 0, g: 0, b: 255, alpha: 0.5 } },
    }).png().toBuffer();
    const optimized = await optimizeBrandingImage({ bytes: source, modificationAllowed: true });
    expect(optimized.extension).toBe("webp");
    expect(optimized.width).toBeLessThanOrEqual(8);
    expect(optimized.height).toBeLessThanOrEqual(4);
    expect(optimized.optimizedHash).toHaveLength(64);
    expect(optimized.originalHash).not.toBe(optimized.optimizedHash);
  });

  it("builds a deterministic object key and enforces budgets", () => {
    const key = brandingObjectKey({ entityKind: "club", entityId: ENTITY, contentHash: "a".repeat(64), extension: "webp" });
    expect(key).toBe(`clubs/${ENTITY}/crest/${"a".repeat(64)}.webp`);
    expect(brandingObjectKey({ entityKind: "club", entityId: ENTITY, contentHash: "a".repeat(64), extension: "webp" })).toBe(key);
    let ledger = emptyLedger();
    ledger = reserveRequest(ledger);
    expect(() => {
      let current = ledger;
      for (let i = 0; i < PHASE65A_LIMITS.requests; i += 1) current = reserveRequest(current);
    }).toThrow(/request_budget_exceeded/);
    expect(() => reserveUpload(emptyLedger(), 50_000_001)).toThrow(/byte_budget_exceeded/);
    expect(() => assertSqlGrowth({ before: 10, after: 40, limit: 20 })).toThrow(/sql_growth_budget_exceeded/);
  });

  it("does not upload twice and keeps an object when SQL fails", () => {
    const objects: { key: string; bytes: number; hash: string }[] = [];
    const rows: { key: string; entityId: string; hash: string }[] = [];
    const deps: {
      hasObject: (key: string) => boolean;
      upload: (key: string, bytes: number, hash: string) => void;
      persist: (row: { key: string; entityId: string; hash: string }) => void;
    } = {
      hasObject: (key) => objects.some((object) => object.key === key),
      upload: () => undefined,
      persist: () => {
        throw new Error("sql_failed");
      },
    };
    const first = ingestBrandingAsset({
      ledger: emptyLedger(), key: "clubs/x/crest/h.webp", bytes: 10, hash: "h", entityId: ENTITY, objects, rows, deps,
    });
    expect(first.unassociated).toBe(true);
    expect(objects).toHaveLength(1);
    deps.persist = () => undefined;
    const second = ingestBrandingAsset({
      ledger: first.ledger, key: "clubs/x/crest/h.webp", bytes: 10, hash: "h", entityId: ENTITY, objects, rows, deps,
    });
    expect(second.uploaded).toBe(false);
    expect(second.persisted).toBe(true);
    const replay = ingestBrandingAsset({
      ledger: second.ledger, key: "clubs/x/crest/h.webp", bytes: 10, hash: "h", entityId: ENTITY, objects, rows, deps,
    });
    expect(replay.uploaded).toBe(false);
    expect(objects).toHaveLength(1);
    expect(rows).toHaveLength(1);
  });

  it("hides an unverified asset and uses a generic placeholder", () => {
    const hidden = mediaAssetDto({
      assetId: null, entityId: ENTITY, assetType: "club_crest", publicUrl: null, width: null, height: null,
      mimeType: null, attribution: null, license: null, licenseUrl: null, sourceFilePage: null, verifiedAt: null,
      objectVerified: false, trademarkNotice: null,
    });
    expect(hidden.availability).toBe("not_collected");
    expect(JSON.stringify(hidden)).not.toContain("secret");
    const placeholder = placeholderLabel("national_team", "BR");
    expect(placeholder.officialMark).toBe(false);
    expect(placeholder.usesCountryFlagAsEmblem).toBe(false);
  });
});
