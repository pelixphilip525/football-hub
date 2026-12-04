/** Bounded image retrieval checks. Rejected bytes are not stored. */

const APPROVED_HOSTS = new Set([
  "commons.wikimedia.org",
  "upload.wikimedia.org",
  "thumb.wikimedia.org",
]);

export class MediaRetrievalError extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

export function assertApprovedImageUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new MediaRetrievalError("unsafe_url");
  }
  if (url.protocol !== "https:") throw new MediaRetrievalError("unsafe_url");
  if (url.username || url.password) throw new MediaRetrievalError("unsafe_url");
  const host = url.hostname.toLowerCase();
  if (!APPROVED_HOSTS.has(host)) throw new MediaRetrievalError("unapproved_host");
  if (isBlockedHost(host)) throw new MediaRetrievalError("unsafe_url");
  return url;
}

export function assertRedirectTarget(location: string, current: URL) {
  const next = new URL(location, current);
  return assertApprovedImageUrl(next.toString());
}

function isBlockedHost(host: string) {
  if (host === "localhost" || host.endsWith(".localhost") || host === "metadata.google.internal") return true;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4) return false;
  const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

export type ImageKind = "png" | "jpeg" | "webp" | "gif" | "svg";

export function detectImageKind(bytes: Buffer): ImageKind | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "webp";
  if (bytes.length >= 6 && (bytes.toString("ascii", 0, 6) === "GIF87a" || bytes.toString("ascii", 0, 6) === "GIF89a")) return "gif";
  const text = bytes.subarray(0, 400).toString("utf8").trim().toLowerCase();
  if (text.startsWith("<svg") || (text.startsWith("<?xml") && text.includes("<svg"))) return "svg";
  return null;
}

export async function readBoundedBody(
  body: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<void>; releaseLock(): void } } | null,
  maxBytes: number,
) {
  if (!body) throw new MediaRetrievalError("oversized_or_empty");
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const step = await reader.read();
      if (step.done || !step.value) break;
      total += step.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new MediaRetrievalError("oversized_or_empty");
      }
      chunks.push(Buffer.from(step.value));
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* The reader was cancelled after the byte limit. */
    }
  }
  if (total === 0) throw new MediaRetrievalError("oversized_or_empty");
  return Buffer.concat(chunks);
}

export function assertSafeImageBytes(bytes: Buffer, limits: { maxBytes: number }) {
  if (bytes.length === 0 || bytes.length > limits.maxBytes) throw new MediaRetrievalError("oversized_or_empty");
  const sample = bytes.subarray(0, Math.min(bytes.length, 8192)).toString("utf8").toLowerCase();
  if (/<script|<!entity|foreignobject|javascript:|href\s*=\s*["']https?:|url\(\s*["']?https?:/.test(sample)) {
    throw new MediaRetrievalError("malicious_svg");
  }
  const kind = detectImageKind(bytes);
  if (!kind) throw new MediaRetrievalError("invalid_signature");
  return kind;
}
