import { createHash } from "node:crypto";

const DEFAULT_EXCLUDE_KEYS = new Set(["observedAt", "fetchedAt", "ingestedAt"]);

export interface DeterministicHashOptions {
  /** When true, sort array elements by their canonical JSON for stable hashing. */
  unorderedArrays?: boolean;
  excludeKeys?: ReadonlySet<string>;
}

function isDateLike(value: unknown): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

function canonicalize(
  value: unknown,
  excludeKeys: ReadonlySet<string>,
  unorderedArrays: boolean,
): unknown {
  if (value === null) return null;

  if (isDateLike(value)) {
    return value.toISOString();
  }

  if (Array.isArray(value)) {
    const mapped = value.map((item) => canonicalize(item, excludeKeys, unorderedArrays));
    if (!unorderedArrays) return mapped;
    const keyed = mapped.map((item, index) => ({
      k: deterministicSortKey(item),
      i: index,
      v: item,
    }));
    keyed.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : a.i - b.i));
    return keyed.map((entry) => entry.v);
  }

  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sortedKeys = Object.keys(record)
      .filter((key) => !excludeKeys.has(key))
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const out: Record<string, unknown> = {};
    for (const key of sortedKeys) {
      out[key] = canonicalize(record[key], excludeKeys, unorderedArrays);
    }
    return out;
  }

  return value;
}

function deterministicSortKey(value: unknown): string {
  return JSON.stringify(canonicalize(value, DEFAULT_EXCLUDE_KEYS, true));
}

export function deterministicHash(value: unknown, options?: DeterministicHashOptions): string {
  const excludeKeys = options?.excludeKeys ?? DEFAULT_EXCLUDE_KEYS;
  const unorderedArrays = options?.unorderedArrays ?? false;
  const canonical = canonicalize(value, excludeKeys, unorderedArrays);
  const serialized = JSON.stringify(canonical);
  return createHash("sha256").update(serialized).digest("hex");
}