/**
 * Safe bigint identity helpers.
 * Prefer string/bigint representations — never coerce large ids via Number().
 */

export function bigintIdToString(value: bigint | string): string {
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string" && /^-?\d+$/.test(value)) return value;
  throw new Error("Invalid bigint identity value");
}

export function parseBigintId(value: string): bigint {
  if (!/^-?\d+$/.test(value)) {
    throw new Error("Invalid bigint identity string");
  }
  return BigInt(value);
}

/** JSON-safe replacer for objects that may contain bigint fields. */
export function jsonReplacer(_key: string, value: unknown): unknown {
  if (typeof value === "bigint") return value.toString();
  return value;
}

export function serializeForJson<T>(value: T): string {
  return JSON.stringify(value, jsonReplacer);
}
