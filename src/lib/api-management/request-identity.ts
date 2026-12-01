import { createHash } from "node:crypto";
import type { EngineRequest } from "./types";

/** Stable JSON for query/body normalization. */
export function canonicalizeParams(
  value: unknown,
): string {
  if (value === null || value === undefined) return "";
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalizeParams(v)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${canonicalizeParams(obj[k])}`)
    .join(",")}}`;
}

export function buildRequestIdentity(req: EngineRequest): string {
  if (req.requestKey?.trim()) {
    return req.requestKey.trim();
  }
  const material = [
    req.provider,
    req.operation,
    req.method ?? "GET",
    req.path,
    canonicalizeParams(req.query ?? {}),
    canonicalizeParams(req.body ?? null),
  ].join("|");
  return createHash("sha256").update(material, "utf8").digest("hex");
}

export function buildCacheKey(req: EngineRequest): string {
  return `cache:${buildRequestIdentity(req)}`;
}
