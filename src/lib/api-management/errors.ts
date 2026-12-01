import type { ErrorClass } from "./types";

export class ApiManagementError extends Error {
  readonly errorClass: ErrorClass;
  readonly retryable: boolean;
  readonly statusCode?: number;
  readonly retryAfterMs?: number;

  constructor(
    errorClass: ErrorClass,
    message: string,
    opts: { retryable?: boolean; statusCode?: number; retryAfterMs?: number } = {},
  ) {
    super(sanitizeErrorMessage(message));
    this.name = "ApiManagementError";
    this.errorClass = errorClass;
    this.retryable = opts.retryable ?? false;
    this.statusCode = opts.statusCode;
    this.retryAfterMs = opts.retryAfterMs;
  }
}

const SECRET_PATTERNS = [
  /api[_-]?key[=:][^&\s]+/gi,
  /authorization:\s*bearer\s+\S+/gi,
  /x-apisports-key[=:\s]+\S+/gi,
  /[?&](key|token|apikey|api_key)=[^&\s]+/gi,
];

/** Strip secret-bearing fragments from diagnostics. */
export function sanitizeErrorMessage(message: string): string {
  let out = message;
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, "[REDACTED]");
  }
  // Truncate long URLs that might embed secrets
  out = out.replace(/https?:\/\/[^\s]+/gi, (url) => {
    try {
      const u = new URL(url);
      u.search = "";
      u.hash = "";
      return u.toString();
    } catch {
      return "[URL]";
    }
  });
  return out;
}

export function classifyHttpStatus(status: number): {
  errorClass: ErrorClass;
  retryable: boolean;
} {
  if (status === 401 || status === 403) {
    return { errorClass: "auth", retryable: false };
  }
  if (status === 404) {
    return { errorClass: "not_found", retryable: false };
  }
  if (status === 429) {
    return { errorClass: "rate_limited", retryable: true };
  }
  if (status === 400 || status === 422) {
    return { errorClass: "validation", retryable: false };
  }
  if (status === 502 || status === 503 || status === 504) {
    return { errorClass: "unavailable", retryable: true };
  }
  if (status >= 500) {
    return { errorClass: "provider_error", retryable: true };
  }
  if (status >= 400) {
    return { errorClass: "provider_error", retryable: false };
  }
  return { errorClass: "internal", retryable: false };
}

export function parseRetryAfterMs(
  header: string | null | undefined,
  nowMs: number,
): number | undefined {
  if (!header) return undefined;
  const asInt = Number(header);
  if (Number.isFinite(asInt) && asInt >= 0) {
    return Math.floor(asInt * 1000);
  }
  const when = Date.parse(header);
  if (Number.isFinite(when)) {
    return Math.max(0, when - nowMs);
  }
  return undefined;
}
