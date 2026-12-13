import { describe, expect, it } from "vitest";
import { adminAccess, adminIdsFromJson } from "../src/lib/admin/access";
import { infrastructureSummary } from "../src/lib/admin/overview";

const owner = "11111111-1111-4111-8111-111111111111";
const member = "22222222-2222-4222-8222-222222222222";

describe("phase 15a admin authorization", () => {
  it("accepts only stored user ids and never an email or a first-user promotion", () => {
    expect(adminIdsFromJson({ ids: [owner, "owner@example.com", "not-a-uuid", owner] })).toEqual([owner]);
    expect(adminIdsFromJson(null)).toEqual([]);
    expect(adminAccess(null, [owner])).toBe("guest");
    expect(adminAccess(member, [])).toBe("denied");
    expect(adminAccess(member, [owner])).toBe("denied");
    expect(adminAccess(owner, [owner])).toBe("admin");
  });

  it("keeps infrastructure status free of secrets", () => {
    const text = JSON.stringify(infrastructureSummary());
    expect(text).not.toMatch(/postgres:\/\//);
    expect(text).not.toMatch(/SUPABASE_SECRET_KEY/);
    expect(text).not.toMatch(/DATABASE_URL/);
    expect(text).not.toContain("eyJ");
  });
});
