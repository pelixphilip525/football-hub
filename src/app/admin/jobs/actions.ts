"use server";

import { decideAdmin } from "@/lib/admin/access";
import { productionExecutionDecision } from "@/lib/admin/jobs";

export async function refuseJobMutation() {
  const access = await decideAdmin();
  if (access !== "admin") return { ok: false as const, error: "Not an administrator." };
  return productionExecutionDecision();
}
