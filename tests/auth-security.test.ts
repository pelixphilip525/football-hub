import { describe, expect, it } from "vitest";
import { R2_BUCKET_ACCESS } from "@/lib/storage/buckets";
import { assertBucketAllowsPublicUrl } from "@/lib/storage/validation";
import { hasSupabaseConfig } from "@/lib/env";

describe("phase 2 security invariants", () => {
  it("keeps history and backups private", () => {
    expect(R2_BUCKET_ACCESS.history).toBe("private");
    expect(R2_BUCKET_ACCESS.backups).toBe("private");
    expect(() => assertBucketAllowsPublicUrl("history")).toThrow();
    expect(() => assertBucketAllowsPublicUrl("backups")).toThrow();
  });

  it("reports supabase config without throwing", () => {
    expect(typeof hasSupabaseConfig()).toBe("boolean");
  });
});
