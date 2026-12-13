import { describe, expect, it } from "vitest";
import { bootstrapDecision, evidenceFreshness, planAdminChange, productionOperationsMutation, recoveryPlan, redactOperationalText } from "@/lib/admin/operations";

const ID = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

describe("phase 15d administration", () => {
  it("keeps grants unapplied and protects the last administrator", () => {
    const grant = planAdminChange({ action: "grant", targetId: OTHER, currentIds: [ID], actorIsAdmin: true });
    expect(grant.ok && grant.applied).toBe(false);
    expect(grant.ok && grant.nextIds).toEqual([ID, OTHER]);
    const repeat = planAdminChange({ action: "grant", targetId: ID, currentIds: [ID], actorIsAdmin: true });
    expect(repeat.ok && repeat.nextIds).toEqual([ID]);
    expect(planAdminChange({ action: "revoke", targetId: ID, currentIds: [ID], actorIsAdmin: true }).ok).toBe(false);
    expect(planAdminChange({ action: "grant", targetId: OTHER, currentIds: [], actorIsAdmin: false }).ok).toBe(false);
    expect(productionOperationsMutation().reason).toBe("production_mutation_disabled");
  });

  it("refuses a production bootstrap write", () => {
    expect(bootstrapDecision({ target: "primary", userId: ID, approve: true, hostsDiffer: true })).toMatchObject({ write: false, reason: "Production administrator grants stay disabled." });
    expect(bootstrapDecision({ target: "test", userId: ID, approve: true, hostsDiffer: true }).write).toBe(false);
    expect(bootstrapDecision({ target: "test", userId: ID, approve: false, hostsDiffer: false }).ok).toBe(false);
  });

  it("redacts secrets and separates checksum evidence from a restore", () => {
    expect(redactOperationalText("postgres://user:secret@host/db token=abc")).not.toContain("secret");
    expect(redactOperationalText("https://bucket.example/file?X-Amz-Signature=abc")).toBe("[redacted]");
    const plan = recoveryPlan({ checksumVerified: true, restoreVerified: false });
    expect(plan.ready).toBe(false);
    expect(plan.createDatabase).toBe(false);
    expect(plan.restoreVerified).toBe(false);
    expect(evidenceFreshness(null)).toBe("unavailable");
    expect(evidenceFreshness(new Date().toISOString())).toBe("recorded");
  });
});