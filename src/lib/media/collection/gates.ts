/** Production collection stays closed unless every gate passes. The token is not enough. */

const FORBIDDEN = [
  "OWNER_PHASE65B1_MEDIA_OK",
  "OWNER_PHASE65B_MEDIA_OK",
  "OWNER_PHASE65A_MEDIA_OK",
  "OWNER_PHASE65A1_MEDIA_OK",
];

export type CollectGateInput = {
  token: string | null;
  backupRecoverable: boolean;
  capacityAllowed: boolean;
  inventoryReconciled: boolean;
};

export function assertCollectGates(input: CollectGateInput) {
  const blockers: string[] = [];
  if (!input.token || FORBIDDEN.includes(input.token) || input.token !== "OWNER_MEDIA_COLLECT_OK") {
    blockers.push("OWNER_MEDIA_COLLECT_APPROVAL=OWNER_MEDIA_COLLECT_OK");
  }
  if (!input.backupRecoverable) blockers.push("backupRecoverable");
  if (!input.capacityAllowed) blockers.push("capacity");
  if (!input.inventoryReconciled) blockers.push("sql_inventory_reconciliation");
  return { ok: blockers.length === 0, blockers };
}
