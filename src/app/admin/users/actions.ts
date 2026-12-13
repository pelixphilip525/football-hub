"use server";

import { decideAdmin } from "@/lib/admin/access";
import { productionOperationsMutation } from "@/lib/admin/operations";

export async function refuseUserMutation() {
  const access = await decideAdmin();
  if (access !== "admin") return { ok: false as const, error: "Not an administrator." };
  return productionOperationsMutation();
}
