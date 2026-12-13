"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getAuthSession } from "@/lib/auth/session";
import { ensureUserProfile } from "@/lib/auth/profiles";
import { createSupabaseServerClient } from "@/lib/auth/supabase/server";
import { requestPasswordRecovery } from "@/lib/auth/services";
import { saveOwnSettings, type AccountPreferences } from "@/lib/football/settings-store";
import { safeTimeZone } from "@/lib/football/calendar";

async function owner() {
  const session = await getAuthSession();
  if (!session.authenticated || !session.userId) redirect("/auth/sign-in");
  const profile = await ensureUserProfile(session.userId);
  return { session, profile };
}

function choice<T extends string>(value: FormDataEntryValue | null, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? value as T : fallback;
}

export async function saveSettingsAction(formData: FormData) {
  const { profile } = await owner();
  const displayName = String(formData.get("displayName") ?? "").trim().slice(0, 80);
  const theme = choice(formData.get("theme"), ["dark", "light", "system"] as const, "system");
  const dateFormat = choice(formData.get("dateFormat"), ["iso", "dmy", "mdy"] as const, "iso");
  const timeFormat = choice(formData.get("timeFormat"), ["24", "12"] as const, "24");
  const competitionId = String(formData.get("competitionId") ?? "");
  const input: Omit<AccountPreferences, "email"> = {
    displayName,
    theme,
    timezone: safeTimeZone(String(formData.get("timezone") ?? "UTC")),
    dateFormat,
    timeFormat,
    competitionId: /^[0-9a-f-]{36}$/i.test(competitionId) ? competitionId : null,
  };
  await saveOwnSettings(profile.id, input);
  revalidatePath("/settings");
  revalidatePath("/profile");
}

export async function updatePasswordAction(formData: FormData) {
  await owner();
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");
  if (password.length < 8 || password !== confirm) redirect("/settings?password=invalid");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.updateUser({ password });
  redirect(error ? "/settings?password=failed" : "/settings?password=updated");
}

export async function sendPasswordResetAction() {
  const { session } = await owner();
  if (!session.email) redirect("/settings?password=failed");
  const result = await requestPasswordRecovery(session.email);
  redirect(result.ok ? "/settings?password=sent" : "/settings?password=failed");
}
