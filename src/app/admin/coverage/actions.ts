"use server";

import { decideAdmin } from "@/lib/admin/access";
import { productionQualityMutation } from "@/lib/admin/quality";

export async function refuseCoverageMutation() {
  const access = await decideAdmin();
  if (access !== "admin") return { ok: false as const, error: "Not an administrator." };
  return productionQualityMutation();
}
