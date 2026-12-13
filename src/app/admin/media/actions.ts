"use server";

import { decideAdmin } from "@/lib/admin/access";
import { productionMediaMutation } from "@/lib/admin/media-library";

export async function refuseMediaMutation() {
  const access = await decideAdmin();
  if (access !== "admin") return { ok: false as const, error: "Not an administrator." };
  return productionMediaMutation();
}
