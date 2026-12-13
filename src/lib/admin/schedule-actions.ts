"use server";

import { redirect } from "next/navigation";
import { decideAdmin } from "@/lib/admin/access";
import { disabledScheduleDraft, insertDisabledSchedule, scheduleWriteTarget } from "@/lib/admin/schedule-store";

export async function saveDisabledSchedule(formData: FormData) {
  const access = await decideAdmin();
  if (access !== "admin") redirect("/auth/sign-in?next=/admin/schedules");
  if (scheduleWriteTarget() !== "test") redirect("/admin/schedules?notice=production-disabled");
  const draft = disabledScheduleDraft({
    name: String(formData.get("name") ?? ""),
    frequencyMinutes: Number(formData.get("frequency")),
    timeZone: String(formData.get("timeZone") ?? "UTC"),
    requestBudget: Number(formData.get("requestBudget")),
  });
  if (!draft.ok) redirect(`/admin/schedules?notice=${encodeURIComponent(draft.reason)}`);
  const saved = await insertDisabledSchedule(draft.draft);
  if (!saved.ok) redirect("/admin/schedules?notice=production-disabled");
  if (saved.enabled) redirect("/admin/schedules?notice=left-unchanged");
  redirect(saved.created ? "/admin/schedules?notice=saved-disabled" : "/admin/schedules?notice=already-disabled");
}
