export const NEWS_APPROVAL = "OWNER_NEWS_COLLECTION_OK";
export const NEWS_MAX_BYTES = 512_000;

export type NewsSource = {
  id: string;
  name: string;
  website: string;
  feedUrl: string | null;
  sourceType: "league" | "club" | "federation" | "publisher";
  allowedFields: Array<"headline" | "publisher" | "publishedAt" | "description" | "canonicalUrl">;
  attribution: string;
  images: "not_permitted";
  storage: "not_permitted";
  refresh: "disabled";
  verifiedAt: string | null;
  enabled: false;
};

/** Disabled until republication permission is verified. A public page is not permission to copy it. */
export const NEWS_SOURCES: NewsSource[] = [
  { id: "premier-league", name: "Premier League", website: "https://www.premierleague.com", feedUrl: null, sourceType: "league", allowedFields: ["headline", "publisher", "publishedAt", "canonicalUrl"], attribution: "Link readers to the original publisher.", images: "not_permitted", storage: "not_permitted", refresh: "disabled", verifiedAt: null, enabled: false },
  { id: "fifa", name: "FIFA", website: "https://www.fifa.com", feedUrl: null, sourceType: "federation", allowedFields: ["headline", "publisher", "publishedAt", "canonicalUrl"], attribution: "Link readers to the original publisher.", images: "not_permitted", storage: "not_permitted", refresh: "disabled", verifiedAt: null, enabled: false },
  { id: "uefa", name: "UEFA", website: "https://www.uefa.com", feedUrl: null, sourceType: "federation", allowedFields: ["headline", "publisher", "publishedAt", "canonicalUrl"], attribution: "Link readers to the original publisher.", images: "not_permitted", storage: "not_permitted", refresh: "disabled", verifiedAt: null, enabled: false },
];

export function assessNewsApply(env: Record<string, string | undefined>, apply: boolean) {
  if (!apply) return { apply: false, blockers: [] as string[] };
  const blockers = [env.OWNER_NEWS_COLLECTION_APPROVAL === NEWS_APPROVAL ? null : "approval_required", NEWS_SOURCES.some((source) => source.enabled) ? null : "no_enabled_source"].filter((item): item is string => item != null);
  return { apply: blockers.length === 0, blockers };
}

export function buildNewsPlan() {
  return { mode: "dry-run" as const, enabledSources: NEWS_SOURCES.filter((source) => source.enabled).length, registeredSources: NEWS_SOURCES.length, requests: 0, retrieval: false, articles: 0 };
}

const BLOCKED_HOST = /^(localhost|metadata\.google\.internal)$/i;
const PRIVATE_HOST = /^(127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[::1\]|::1)/;

export function assertPublicNewsUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false as const, reason: "invalid_url" };
  }
  if (url.protocol !== "https:") return { ok: false as const, reason: "https_required" };
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (BLOCKED_HOST.test(host) || PRIVATE_HOST.test(host) || host.endsWith(".local") || host === "169.254.169.254") return { ok: false as const, reason: "blocked_host" };
  const octets = host.split(".").map(Number);
  if (octets.length === 4 && octets[0] === 172 && octets[1] != null && octets[1] >= 16 && octets[1] <= 31) return { ok: false as const, reason: "blocked_host" };
  return { ok: true as const, url };
}

export function sanitizeNewsText(value: string) {
  return value.replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim().slice(0, 280);
}

export function parseNewsFeed(xml: string) {
  if (xml.length > NEWS_MAX_BYTES) return { ok: false as const, reason: "oversized" };
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return { ok: false as const, reason: "unsafe_xml" };
  const chunks = [...xml.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)];
  const articles = chunks.flatMap((chunk) => {
    const body = chunk[2] ?? "";
    const title = sanitizeNewsText(readTag(body, "title") ?? "");
    const link = readLink(body);
    const published = readTag(body, "pubDate") ?? readTag(body, "published") ?? readTag(body, "updated");
    const description = sanitizeNewsText(readTag(body, "description") ?? readTag(body, "summary") ?? "");
    if (!title || !link) return [];
    const safe = assertPublicNewsUrl(link);
    if (!safe.ok) return [];
    return [{ headline: title, canonicalUrl: safe.url.toString(), publishedAt: published, description: description || null }];
  });
  const seen = new Set<string>();
  return { ok: true as const, articles: articles.filter((item) => (seen.has(item.canonicalUrl) ? false : (seen.add(item.canonicalUrl), true))) };
}

function readTag(body: string, tag: string) {
  const match = body.match(new RegExp(`<${tag}\\b[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?<\\/${tag}>`, "i"));
  return match?.[1]?.trim() ?? null;
}

function readLink(body: string) {
  const atom = body.match(/<link\b[^>]*href=["']([^"']+)["'][^>]*\/?>/i)?.[1];
  return atom ?? readTag(body, "link") ?? readTag(body, "id");
}

export function resumePending<T extends { id: string }>(items: T[], completed: string[]) {
  const done = new Set(completed);
  return items.filter((item) => !done.has(item.id));
}

export function conditionalHeaders(checkpoint: { etag?: string | null; lastModified?: string | null }) {
  const headers: Record<string, string> = { accept: "application/rss+xml, application/atom+xml, text/xml" };
  if (checkpoint.etag) headers["if-none-match"] = checkpoint.etag;
  if (checkpoint.lastModified) headers["if-modified-since"] = checkpoint.lastModified;
  return headers;
}

export function classifyFeedResponse(status: number) {
  if (status === 304) return "unchanged" as const;
  if (status >= 200 && status < 300) return "ok" as const;
  if (status === 429 || status >= 500) return "retry" as const;
  return "failed" as const;
}

export function backoffMs(attempt: number) {
  return Math.min(30_000, 500 * 2 ** Math.max(0, attempt));
}

export function withinRequestBudget(used: number, limit: number) {
  return used < limit;
}

export function isolateSourceResults(results: Array<{ id: string; ok: boolean }>) {
  return { succeeded: results.filter((item) => item.ok).map((item) => item.id), failed: results.filter((item) => !item.ok).map((item) => item.id) };
}

export function associateVerifiedEntity(entityId: string | null, verified: boolean) {
  return verified && entityId ? entityId : null;
}
