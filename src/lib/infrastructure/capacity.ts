/**
 * Storage planning against the documented Neon Free decimal-gigabyte limit.
 * SQL inventory is not Neon billable storage. 1 decimal GB is 1_000_000_000 bytes.
 */
export const DECIMAL_GB_BYTES = 1_000_000_000;
export const BINARY_GIB_BYTES = 1_073_741_824;
export const STRESS_MULTIPLIER = 1.5;
export const MIB = 1024 * 1024;

export type CapacityInput = {
  inventoryBytes: number;
  authorizedGrowthBytes: number;
  projectedRestoreBytes: number;
  planLimitBytes?: number;
  stressMultiplier?: number;
};

export type CapacityProjection = {
  projectedBytes: number;
  stressedBytes: number;
  unstressedReserveBytes: number;
  stressedReserveBytes: number;
  planLimitBytes: number;
  stressMultiplier: number;
  accepted: boolean;
};

export type InventoryRow = {
  endpoint: string;
  name: string;
  bytes: number;
};

export function projectCapacity(input: CapacityInput): CapacityProjection {
  const planLimitBytes = input.planLimitBytes ?? DECIMAL_GB_BYTES;
  const stressMultiplier = input.stressMultiplier ?? STRESS_MULTIPLIER;
  if (!Number.isFinite(stressMultiplier) || stressMultiplier < 1) {
    throw new Error("stress multiplier must stay at least 1");
  }
  const projectedBytes = input.inventoryBytes + input.authorizedGrowthBytes + input.projectedRestoreBytes;
  const stressedBytes = Math.ceil(projectedBytes * stressMultiplier);
  const unstressedReserveBytes = planLimitBytes - projectedBytes;
  const stressedReserveBytes = planLimitBytes - stressedBytes;
  return {
    projectedBytes,
    stressedBytes,
    unstressedReserveBytes,
    stressedReserveBytes,
    planLimitBytes,
    stressMultiplier,
    accepted: stressedReserveBytes > 0 && unstressedReserveBytes > 0,
  };
}

/** One row per endpoint and database name. Pooled and direct views of the same database must not both be added. */
export function dedupeInventory(rows: InventoryRow[]) {
  const seen = new Set<string>();
  const unique: InventoryRow[] = [];
  let duplicateCount = 0;
  for (const row of rows) {
    const key = `${row.endpoint}|${row.name}`;
    if (seen.has(key)) {
      duplicateCount += 1;
      continue;
    }
    seen.add(key);
    unique.push(row);
  }
  return {
    unique,
    duplicateCount,
    totalBytes: unique.reduce((sum, row) => sum + row.bytes, 0),
  };
}

/**
 * Bytes that must leave the projection before ceil(projected × stress) fits under the plan limit.
 * This is the unstressed gap to floor(limit / multiplier), not the stressed overage.
 */
export function minimumReclamationBytes(
  projectedBytes: number,
  planLimitBytes = DECIMAL_GB_BYTES,
  stressMultiplier = STRESS_MULTIPLIER,
) {
  if (!Number.isFinite(stressMultiplier) || stressMultiplier < 1) {
    throw new Error("stress multiplier must stay at least 1");
  }
  const fits = Math.floor(planLimitBytes / stressMultiplier);
  return Math.max(0, projectedBytes - fits);
}

export function decimalMegabytes(bytes: number) {
  return Number((bytes / 1_000_000).toFixed(3));
}

export function binaryMebibytes(bytes: number) {
  return Number((bytes / MIB).toFixed(3));
}
