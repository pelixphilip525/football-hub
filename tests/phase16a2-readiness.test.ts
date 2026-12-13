import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dropAdminId, revokeDecision } from "@/lib/admin/bootstrap";

const stale = "92fac6f9-eb5e-42a3-8149-3af44b3f975d";
const keep = "ca52cee5-4934-4e7a-b25a-50aaefb4742c";

function hash(path: string) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

describe("phase 16a2 readiness", () => {
  it("removes only the obsolete TEST administrator id", () => {
    expect(dropAdminId([keep, stale], stale, keep)).toMatchObject({ ok: true, ids: [keep], removed: true });
    expect(dropAdminId([keep], stale, keep)).toMatchObject({ ok: true, ids: [keep], removed: false });
    expect(dropAdminId([stale], stale, keep).ok).toBe(false);
    expect(dropAdminId([keep], keep, keep).ok).toBe(false);
    expect(revokeDecision({ target: "primary", removeId: stale, keepId: keep, approve: true, hostsDiffer: true, removeUserPresence: "absent" }).write).toBe(false);
    expect(revokeDecision({ target: "test", removeId: stale, keepId: keep, approve: true, hostsDiffer: true, removeUserPresence: "unknown" }).write).toBe(false);
    expect(revokeDecision({ target: "test", removeId: stale, keepId: keep, approve: false, hostsDiffer: true, removeUserPresence: "absent" }).write).toBe(false);
    expect(revokeDecision({ target: "test", removeId: stale, keepId: keep, approve: true, hostsDiffer: true, removeUserPresence: "absent" })).toMatchObject({ write: true });
  });

  it("keeps migration 0002 unchanged and hashes the additive migration", () => {
    expect(hash("drizzle/0002_phase14d_app_columns.sql")).toBe("73ca31325ccdfceaebaf31960201010ff424e98e22ff1d9a45ba140e63a83625");
    expect(hash("drizzle/0003_phase16a2_operations.sql")).toBe("0a6cd528d7b87175cffb8af89cec9a675d92cb153958c6bf11752bce62b4ea73");
    const sql = readFileSync("drizzle/0003_phase16a2_operations.sql", "utf8");
    expect(sql).toContain("collection_schedules_frequency_check");
    expect(sql).toContain("news_articles_canonical_url_unique");
    expect(sql).not.toContain("media_checkpoints");
    expect(sql).not.toContain("provider_requests");
  });

  it("records that the partial restore removed only Neon column versions", () => {
    const review = JSON.parse(readFileSync("docs/ops/phase16a2-restore-review.json", "utf8")) as { pgAttverLinesRemoved: number; nonPgAttverLinesRemoved: number; createStatementsPreserved: boolean; cleanRestoreVerified: boolean };
    expect(review.pgAttverLinesRemoved).toBe(711);
    expect(review.nonPgAttverLinesRemoved).toBe(0);
    expect(review.createStatementsPreserved).toBe(true);
    expect(review.cleanRestoreVerified).toBe(true);
  });
});
