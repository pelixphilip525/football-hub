import { connection } from "next/server";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuthSession } from "@/lib/auth/session";
import { ensureUserProfile } from "@/lib/auth/profiles";
import { signOutAction } from "@/lib/auth/actions";
import { formatPreferenceDate, formatPreferenceTime, loadOwnSettings, loadPreferenceCompetitions } from "@/lib/football/settings-store";
import { sendPasswordResetAction, updatePasswordAction } from "@/lib/football/settings-actions";
import { SettingsForm } from "@/app/settings/settings-form";

export const instant = false;
export const metadata: Metadata = { title: "Settings", description: "Account preferences for the signed-in profile." };

const PASSWORD_NOTE: Record<string, string> = {
  updated: "Password updated for this account.",
  invalid: "Use at least 8 characters and enter the same password twice.",
  failed: "The password request was not completed.",
  sent: "A password reset email was requested for this account.",
};

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ password?: string }> }) {
  await connection();
  const session = await getAuthSession();
  if (!session.authenticated || !session.userId) redirect("/auth/sign-in");
  const profile = await ensureUserProfile(session.userId);
  const [settings, competitions] = await Promise.all([
    loadOwnSettings(profile.id, session.email ?? ""),
    loadPreferenceCompetitions().catch(() => []),
  ]);
  const query = await searchParams;
  const note = query.password ? PASSWORD_NOTE[query.password] : null;
  const preferred = competitions.find((item) => item.id === settings.competitionId);
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <header>
        <h1 className="font-display text-4xl tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-muted">Account preferences are stored for this signed-in profile. The header theme button stays in this browser until you save.</p>
      </header>
      <section className="rounded-2xl border border-border bg-card p-4 text-sm">
        <h2 className="font-display text-xl">Account</h2>
        <p className="mt-2">Email {settings.email || "not available"}</p>
        <p className="mt-1 text-xs text-faint"><Link className="text-primary" href="/profile">Profile</Link> · <Link className="text-primary" href="/favorites">Favorites</Link> · <Link className="text-primary" href="/dream-xi">Dream XI</Link></p>
      </section>
      <SettingsForm settings={settings} competitions={competitions} preview={formatPreferenceDate(new Date(), settings.dateFormat)} timePreview={formatPreferenceTime(new Date("2026-12-11T15:30:00.000Z"), settings.timeFormat)} />
      {preferred ? <p className="text-sm"><Link className="text-primary" href={`/calendar?competition=${preferred.slug}&tz=${encodeURIComponent(settings.timezone)}`}>Open the calendar for {preferred.name}</Link></p> : <p className="text-sm"><Link className="text-primary" href={`/calendar?tz=${encodeURIComponent(settings.timezone)}`}>Open the calendar in the saved timezone</Link></p>}
      <section className="space-y-3 rounded-2xl border border-border bg-card p-4">
        <h2 className="font-display text-xl">Password</h2>
        {note ? <p className="text-sm text-muted">{note}</p> : null}
        <form className="space-y-2" action={updatePasswordAction}>
          <input className="w-full rounded-lg border border-border bg-background px-3 py-2" name="password" type="password" autoComplete="new-password" aria-label="New password" placeholder="New password" />
          <input className="w-full rounded-lg border border-border bg-background px-3 py-2" name="confirm" type="password" autoComplete="new-password" aria-label="Confirm password" placeholder="Confirm password" />
          <button className="rounded-lg border border-border px-3 py-2 text-sm" type="submit">Update password</button>
        </form>
        <form action={sendPasswordResetAction}><button className="text-sm text-primary" type="submit">Email a password reset link</button></form>
      </section>
      <section className="rounded-2xl border border-border bg-card p-4 text-sm">
        <h2 className="font-display text-xl">Privacy</h2>
        <p className="mt-2 text-muted">Favorites and private Dream XI squads are visible only to this account. A public squad is visible to anyone with its link. Notifications and extra languages are not active.</p>
      </section>
      <form action={signOutAction}><button className="rounded-lg border border-border px-3 py-2 text-sm" type="submit">Sign out</button></form>
    </div>
  );
}
