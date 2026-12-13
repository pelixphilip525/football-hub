"use client";

import { useTheme } from "next-themes";
import { saveSettingsAction } from "@/lib/football/settings-actions";
import type { AccountPreferences } from "@/lib/football/settings-store";

const ZONES = ["UTC", "Europe/London", "Europe/Paris", "America/New_York", "America/Los_Angeles", "Asia/Riyadh"] as const;

export function SettingsForm({ settings, competitions, preview, timePreview }: { settings: AccountPreferences; competitions: Array<{ id: string; name: string; slug: string }>; preview: string; timePreview: string }) {
  const { setTheme } = useTheme();
  return (
    <form className="space-y-3 rounded-2xl border border-border bg-card p-4" action={async (formData) => { await saveSettingsAction(formData); setTheme(String(formData.get("theme") ?? "system")); }}>
      <label className="block text-sm">Display name<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="displayName" defaultValue={settings.displayName} maxLength={80} /></label>
      <label className="block text-sm">Account theme<select className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="theme" defaultValue={settings.theme}><option value="system">System</option><option value="dark">Dark</option><option value="light">Light</option></select></label>
      <p className="text-xs text-faint">The header theme button changes this browser only. Saving here stores the theme on the account and applies it in this browser.</p>
      <label className="block text-sm">Timezone<select className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="timezone" defaultValue={settings.timezone}>{ZONES.map((zone) => <option key={zone} value={zone}>{zone}</option>)}{ZONES.includes(settings.timezone as typeof ZONES[number]) ? null : <option value={settings.timezone}>{settings.timezone}</option>}</select></label>
      <label className="block text-sm">Date format<select className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="dateFormat" defaultValue={settings.dateFormat}><option value="iso">Year-month-day</option><option value="dmy">Day/month/year</option><option value="mdy">Month/day/year</option></select></label>
      <p className="text-xs text-faint">Preview for today: {preview}</p>
      <label className="block text-sm">Time format<select className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="timeFormat" defaultValue={settings.timeFormat}><option value="24">24-hour</option><option value="12">12-hour</option></select></label>
      <p className="text-xs text-faint">15:30 UTC displays as {timePreview}. Public pages keep their existing kickoff display.</p>
      <label className="block text-sm">Preferred competition<select className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="competitionId" defaultValue={settings.competitionId ?? ""}><option value="">None</option>{competitions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <button className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-background" type="submit">Save account preferences</button>
    </form>
  );
}
