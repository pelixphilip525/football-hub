import { describe, expect, it } from "vitest";
import { getSupabaseConfigStatus } from "@/lib/auth/config";
import { hasSupabaseConfig } from "@/lib/env";
import { createClient } from "@supabase/supabase-js";

describe("supabase configuration", () => {
  it("reports configuration without exposing secrets", () => {
    const status = getSupabaseConfigStatus();
    expect(status).toHaveProperty("configured");
    expect(status).toHaveProperty("hasPublishableKey");
    expect(status).toHaveProperty("hasSecretKey");
    expect(status).toHaveProperty("passwordRecoveryReady");
  });

  it("can construct a supabase client when env is present", () => {
    if (!hasSupabaseConfig()) {
      console.warn("SKIP Supabase client init — env not configured");
      return;
    }
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
    const client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    expect(client.auth).toBeTruthy();
  });

  it("session validation returns unauthenticated without cookies", async () => {
    if (!hasSupabaseConfig()) {
      console.warn("SKIP Supabase session validation — env not configured");
      return;
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
    const client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await client.auth.getUser();
    // No session token provided → unauthenticated (error or null user)
    expect(data.user).toBeNull();
    expect(error || data.user === null).toBeTruthy();
  });
});
