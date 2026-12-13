import { describe, expect, it } from "vitest";
import { assessTransferApply, feesAreComparable, normalizeTransferType, presentFee, resolveUniqueIdentity, reviewTransferCandidates, transferIdentityKey, verificationLabel } from "../src/lib/transfers/collection";
import { assertPublicNewsUrl, assessNewsApply, associateVerifiedEntity, backoffMs, classifyFeedResponse, conditionalHeaders, isolateSourceResults, parseNewsFeed, resumePending, sanitizeNewsText, withinRequestBudget } from "../src/lib/news/collection";

describe("phase 13b transfers and news", () => {
  it("normalizes transfer types and does not invent a free transfer or a zero fee", () => {
    expect(normalizeTransferType("Loan")).toBe("loan");
    expect(normalizeTransferType("return from loan")).toBe("loan_return");
    expect(normalizeTransferType("mystery")).toBe("other");
    expect(presentFee({ amount: null, currency: null, undisclosed: false })).toMatchObject({ label: "Not stored", amount: null });
    expect(presentFee({ amount: null, currency: "EUR", undisclosed: true })).toMatchObject({ label: "Undisclosed", amount: null });
    expect(feesAreComparable(["EUR", "GBP"])).toBe(false);
    expect(feesAreComparable(["EUR", "EUR"])).toBe(true);
    expect(verificationLabel("rumour")).toBe("Rumour");
    expect(verificationLabel("medium")).toBe("Not confirmed");
  });

  it("defers ambiguous identities and skips duplicate transfer keys", () => {
    expect(resolveUniqueIdentity([])).toMatchObject({ reason: "unresolved" });
    expect(resolveUniqueIdentity([{ id: "a" }, { id: "b" }])).toMatchObject({ reason: "ambiguous" });
    const key = transferIdentityKey({ playerId: "p", fromTeamId: "a", toTeamId: "b", effectiveDate: "2026-01-01", transferType: "permanent" });
    const [row] = reviewTransferCandidates([{
      playerName: "A", fromName: "A", toName: "B", rawType: "permanent", effectiveDate: "2026-01-01", amount: null, currency: null, undisclosed: false,
      playerMatches: [{ id: "p" }], fromMatches: [{ id: "a" }], toMatches: [{ id: "b" }],
    }], new Set([key]));
    expect(row).toMatchObject({ duplicate: true, reason: "duplicate", inferredFree: false });
    expect(assessTransferApply({}, true).blockers).toContain("approval_required");
    expect(assessTransferApply({}, false).apply).toBe(false);
  });

  it("parses feeds, rejects unsafe XML and private hosts, and deduplicates articles", () => {
    const rss = `<?xml version="1.0"?><rss><channel><item><title>Match report</title><link>https://example.com/a</link><pubDate>Fri, 11 Dec 2026 12:00:00 GMT</pubDate><description>A short &amp; permitted note.</description></item><item><title>Again</title><link>https://example.com/a</link></item></channel></rss>`;
    const atom = parseNewsFeed(`<feed><entry><title>Atom headline</title><link href="https://example.com/b" /></entry></feed>`);
    const parsed = parseNewsFeed(rss);
    expect(parsed.ok ? parsed.articles : []).toHaveLength(1);
    expect(atom.ok ? atom.articles[0]?.canonicalUrl : null).toBe("https://example.com/b");
    expect(parseNewsFeed(`<!DOCTYPE foo [<!ENTITY x "y">]><rss></rss>`)).toMatchObject({ ok: false, reason: "unsafe_xml" });
    expect(sanitizeNewsText(`<script>alert(1)</script><b>Safe</b>`)).toBe("Safe");
    expect(assertPublicNewsUrl("http://example.com/a").ok).toBe(false);
    expect(assertPublicNewsUrl("https://127.0.0.1/a")).toMatchObject({ ok: false, reason: "blocked_host" });
    expect(assertPublicNewsUrl("https://169.254.169.254/latest")).toMatchObject({ ok: false });
    expect(resumePending([{ id: "a" }, { id: "b" }], ["a"]).map((item) => item.id)).toEqual(["b"]);
    expect(assessNewsApply({ OWNER_NEWS_COLLECTION_APPROVAL: "OWNER_NEWS_COLLECTION_OK" }, true).blockers).toContain("no_enabled_source");
    expect(parseNewsFeed("x".repeat(512_001))).toMatchObject({ ok: false, reason: "oversized" });
    expect(conditionalHeaders({ etag: "abc", lastModified: "Fri, 11 Dec 2026 12:00:00 GMT" })["if-none-match"]).toBe("abc");
    expect(classifyFeedResponse(304)).toBe("unchanged");
    expect(backoffMs(3)).toBe(4_000);
    expect(withinRequestBudget(2, 2)).toBe(false);
    expect(isolateSourceResults([{ id: "a", ok: true }, { id: "b", ok: false }]).failed).toEqual(["b"]);
    expect(associateVerifiedEntity("player-1", false)).toBeNull();
  });
});
