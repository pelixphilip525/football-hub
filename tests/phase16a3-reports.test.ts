import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadPhase16A3LiveCheck, loadPhase16A3Report, permissionFailsClosed } from "@/lib/admin/phase16a3-report";

describe("phase 16A.3 reports", () => {
  it("fails closed for unverified permissions and keeps collection off", () => {
    expect(permissionFailsClosed("unverified")).toBe(true);
    expect(permissionFailsClosed("unsupported")).toBe(true);
    expect(permissionFailsClosed("restricted")).toBe(true);
    expect(permissionFailsClosed("allowed")).toBe(false);
    const report = loadPhase16A3Report();
    expect(report?.liveCalls).toBe(0);
    expect(report?.collectionExecution).toBe("disabled");
    expect(report?.permissions.every((item) => item.storage !== "unrestricted")).toBe(true);
  });

  it("treats a missing coverage cell as untested and records the checksum-verified dump", () => {
    const coverage = JSON.parse(readFileSync("docs/ops/phase16a3-coverage-matrix.json", "utf8")) as {
      missingCell: string;
      competitions: string[];
      cells: { status: string; competition?: string; evidence?: string }[];
    };
    expect(coverage.missingCell).toBe("untested");
    expect(coverage.competitions).toContain("saudi_pro_league");
    expect(coverage.competitions).toContain("afc_champions_league_elite");
    expect(coverage.cells.filter((cell) => cell.status === "verified")).toEqual([]);
    expect(coverage.cells.some((cell) => cell.status === "live_verified" && cell.competition === "premier_league")).toBe(true);
    expect(loadPhase16A3LiveCheck()?.requests.total).toBe(11);
    const backup = JSON.parse(readFileSync("docs/ops/phase16a3-backup-evidence.json", "utf8")) as {
      sha256: string;
      downloadChecksumMatches: boolean;
      restoreValidated: boolean;
      counts: { matches: number; foreignKeys: number; administrators: number };
    };
    expect(backup.sha256).toBe("01b0d2a03579538f3c9282df5deeb6c52e0e9802ad482d8aa90a52da1abe255f");
    expect(backup.downloadChecksumMatches).toBe(true);
    expect(backup.restoreValidated).toBe(true);
    expect(backup.counts.matches).toBe(17817);
    expect(backup.counts.foreignKeys).toBe(117);
    expect(backup.counts.administrators).toBe(1);
  });
});
