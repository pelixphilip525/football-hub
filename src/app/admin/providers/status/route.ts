import { connection } from "next/server";
import { NextResponse } from "next/server";
import { decideAdmin } from "@/lib/admin/access";
import { loadProviderCentre } from "@/lib/admin/provider-centre";

export async function GET() {
  await connection();
  const access = await decideAdmin();
  if (access === "guest") return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  if (access !== "admin") return NextResponse.json({ error: "Not an administrator." }, { status: 403 });
  const data = await loadProviderCentre();
  return NextResponse.json({
    providers: data.providers.map((item) => ({ code: item.code, configuredSlots: item.configuredSlots, recordedSlots: item.recordedSlots })),
    reconciliation: data.reconciliation.map((row) => ({ providerCode: row.providerCode, classification: row.classification })),
    quotas: data.quotas.map((group) => ({ provider: group.provider, remaining: group.remaining.state })),
  });
}
