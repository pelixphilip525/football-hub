import { describe, expect, it } from "vitest";
import { projectCapacity } from "../src/lib/infrastructure/capacity";
import { retryAllowed } from "../src/lib/db/transient";
import { assertPhase64d3aApproval } from "../scripts/phase64d3a/approvals";
import { MAX_RESTORE_SQL_BYTES, MAX_TEST_SQL_BYTES } from "../scripts/phase64d3a/scope";

describe("phase 6.4D.3A", () => {
  it("rejects a 6.4D.2C.2 token", () => {
    const key = "OWNER_PHASE64D3A_API_APPROVAL_TOKEN";
    const previous = process.env[key];
    process.env[key] = "OWNER_PHASE64D2C2_API_OK";
    expect(() => assertPhase64d3aApproval("api")).toThrow(/previous phase token/);
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });

  it("projects the authorized TEST growth and the 75 MiB restore ceiling", () => {
    const projection = projectCapacity({
      inventoryBytes: 483_950_592,
      authorizedGrowthBytes: MAX_TEST_SQL_BYTES,
      projectedRestoreBytes: MAX_RESTORE_SQL_BYTES,
    });
    expect(MAX_RESTORE_SQL_BYTES).toBe(78_643_200);
    expect(projection.projectedBytes).toBe(483_950_592 + 5_242_880 + 78_643_200);
    expect(projection.accepted).toBe(true);
  });

  it("does not replay a write after a dropped connection", () => {
    const error = new Error("write CONNECT_TIMEOUT");
    expect(retryAllowed("read", error)).toBe(true);
    expect(retryAllowed("write", error)).toBe(false);
    expect(retryAllowed("transaction", error)).toBe(false);
    expect(retryAllowed("read", new Error("expected 0 to be 2"))).toBe(false);
  });
});
