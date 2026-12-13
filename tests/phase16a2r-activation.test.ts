import { describe, expect, it } from "vitest";
import { blockerLines, operationalLines, POST_IMPORT_BACKUP_SHA256, POST_REPAIR_BACKUP_SHA256, PRE_MIGRATION_BACKUP_SHA256, readCleanRestoreEvidence, readPostImportRecovery, readPostRepairRecovery, readPostMigrationBackupPlan } from "@/lib/admin/overview";
import { disabledScheduleDraft, scheduleWriteTarget } from "@/lib/admin/schedule-store";

describe("phase 16A.2-R activation", () => {
  it("keeps disabled schedules off production and accepts a valid disabled draft", () => {
    expect(disabledScheduleDraft({ name: "News", frequencyMinutes: 15, timeZone: "UTC", requestBudget: 10 }).ok).toBe(true);
    expect(disabledScheduleDraft({ name: "News", frequencyMinutes: 4, timeZone: "UTC", requestBudget: 10 }).ok).toBe(false);
    const same = scheduleWriteTarget({ DATABASE_DIRECT_URL: "postgres://user:secret@test-host.example/neondb", TEST_DATABASE_DIRECT_URL: "postgres://user:secret@test-host.example/neondb" });
    const different = scheduleWriteTarget({ DATABASE_DIRECT_URL: "postgres://user:secret@production-host.example/neondb", TEST_DATABASE_DIRECT_URL: "postgres://user:secret@test-host.example/neondb" });
    expect(same).toBe("test");
    expect(different).toBe("refused");
    expect(scheduleWriteTarget({})).toBe("refused");
  });

  it("shows both dumps as clean-restore-verified", () => {
    const restore = readCleanRestoreEvidence();
    expect(restore.verified).toBe(true);
    expect(restore.sha256).toBe(PRE_MIGRATION_BACKUP_SHA256);
    expect(restore.schema).toBe("pre-migration");
    const post = readPostMigrationBackupPlan();
    expect(post.approved).toBe(true);
    expect(post.taken).toBe(true);
    expect(post.restoreValidated).toBe(true);
    expect(post.restoreDatabase).toBe("football_hub_postmigration_20261212");
    expect(post.sha256).toBe("01b0d2a03579538f3c9282df5deeb6c52e0e9802ad482d8aa90a52da1abe255f");
    const lines = operationalLines({ news: { state: "stored", value: 0 }, schedules: { state: "stored", value: 0 }, enabledSchedules: 0, cleanRestoreVerified: true });
    const imported = readPostImportRecovery();
    expect(imported.verified).toBe(true);
    expect(imported.sha256).toBe(POST_IMPORT_BACKUP_SHA256);
    expect(imported.database).toBe("football_hub_postimport_20261212");
    expect(lines.find((item) => item.name === "Backup verification")?.detail).toContain("football_hub_postmigration_20261212");
    const repaired = readPostRepairRecovery();
    expect(repaired.verified).toBe(true);
    expect(repaired.sha256).toBe(POST_REPAIR_BACKUP_SHA256);
    expect(repaired.database).toBe("football_hub_postrepair_20261212");
    expect(lines.find((item) => item.name === "Backup verification")?.detail).toContain("football_hub_postimport_20261212");
    expect(lines.find((item) => item.name === "Backup verification")?.detail).toContain("football_hub_postrepair_20261212");
    expect(lines.find((item) => item.name === "Backup verification")?.detail).not.toContain("has not been restored");
    expect(lines.find((item) => item.name === "News collection")?.detail).toContain("0 articles");
    expect(blockerLines({ pendingMigration: null, postMigrationBackupTaken: false }).join(" ")).not.toMatch(/0002 is pending|No news article table|direct SQL client/);
  });
});
