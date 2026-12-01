import { describe, expect, it } from "vitest";
import { GET } from "@/app/api/health/infrastructure/route";
import { NextRequest } from "next/server";

describe("infrastructure health endpoint", () => {
  it("returns cheap summary without deep probes by default", async () => {
    const request = new NextRequest("http://localhost:3000/api/health/infrastructure");
    const response = await GET(request);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.deepProbe).toBe(false);
    expect(body.database.pooled).toBeNull();
    expect(body.r2.buckets).toEqual([]);
    expect(JSON.stringify(body)).not.toMatch(/postgresql:\/\//i);
    expect(JSON.stringify(body)).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+/);
    expect(body.env).not.toHaveProperty("SUPABASE_SECRET_KEY");
    expect(typeof body.env.supabaseSecretConfigured).toBe("boolean");
    // Credential fingerprints and duplicate env-var groupings stay off public health.
    expect(body.env.credentials).toMatchObject({
      totalConfigured: expect.any(Number),
      hasDuplicates: expect.any(Boolean),
    });
    expect(body.env.credentials).not.toHaveProperty("duplicateEnvVarGroups");
    expect(body.env.credentials).not.toHaveProperty("slotNumbersByProvider");
    expect(JSON.stringify(body)).not.toMatch(/fingerprint/i);
  });

  it("rejects unauthorized deep probes", async () => {
    const request = new NextRequest(
      "http://localhost:3000/api/health/infrastructure?deep=1",
    );
    const response = await GET(request);
    expect(response.status).toBe(401);
    const body = await response.json();
    expect(body.ok).toBe(false);
  });
});
