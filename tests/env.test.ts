import { describe, expect, it } from "vitest";
import {
  hasDatabaseConfig,
  hasR2Config,
  hasSupabaseConfig,
  listConfiguredCredentialSlots,
  serverEnvSchema,
} from "@/lib/env/schema";

describe("environment schema", () => {
  it("parses defaults without secrets", () => {
    const parsed = serverEnvSchema.parse({
      NEXT_PUBLIC_APP_URL: "http://localhost:3000",
    });
    expect(parsed.NEXT_PUBLIC_APP_NAME).toBe("Football Hub");
    expect(parsed.R2_MEDIA_BUCKET).toBe("football-hub-media");
    expect(parsed.R2_MAX_UPLOAD_BYTES).toBe(5_242_880);
    expect(parsed.NEON_STORAGE_BUDGET_BYTES).toBe(1_073_741_824);
  });

  it("counts dynamic credential slots without returning values", () => {
    const slots = listConfiguredCredentialSlots({
      API_FOOTBALL_KEY_01: "x",
      API_FOOTBALL_KEY_02: "y",
      API_FOOTBALL_KEY_99: "z",
      FOOTBALL_DATA_KEY_01: "z",
      FOOTBALL_DATA_KEY_02: "",
      UNRELATED: "nope",
    });
    expect(slots.apiFootballSlots).toBe(3);
    expect(slots.footballDataSlots).toBe(1);
    expect(slots.totalConfigured).toBe(4);
    expect(slots.slotNumbersByProvider.api_football).toEqual([1, 2, 99]);
    expect(JSON.stringify(slots)).not.toMatch(/"x"|"y"|"z"/);
  });

  it("detects missing infrastructure flags from empty env", () => {
    const empty = {} as NodeJS.ProcessEnv;
    expect(hasDatabaseConfig(empty)).toBe(false);
    expect(hasSupabaseConfig(empty)).toBe(false);
    expect(hasR2Config(empty)).toBe(false);
  });
});
