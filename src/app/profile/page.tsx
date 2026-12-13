import { connection } from "next/server";
import Link from "next/link";
import { getAuthSession } from "@/lib/auth/session";
import { getOwnUserProfile } from "@/lib/auth/profiles";
import { signOutAction } from "@/lib/auth/actions";

export const instant = false;

export default async function ProfilePage() {
  await connection();
  const session = await getAuthSession();
  if (!session.authenticated || !session.userId) {
    return null;
  }

  const profile = await getOwnUserProfile();

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-6 py-16">
      <h1 className="font-display text-3xl tracking-tight">Profile</h1>
      <p className="mt-2 text-sm text-muted">
        Server-verified session and Neon-owned profile (Phase 2).
      </p>

      <dl className="mt-8 space-y-3 rounded-[var(--radius-card)] border border-border bg-card p-5 text-sm">
        <div>
          <dt className="text-muted">Authenticated email</dt>
          <dd>{session.email ?? "(none)"}</dd>
        </div>
        <div>
          <dt className="text-muted">Supabase user id</dt>
          <dd className="font-mono text-xs">{session.userId}</dd>
        </div>
        <div>
          <dt className="text-muted">Neon profile id</dt>
          <dd className="font-mono text-xs">{profile.id}</dd>
        </div>
        <div>
          <dt className="text-muted">Display name</dt>
          <dd>{profile.displayName ?? "(unset)"}</dd>
        </div>
      </dl>

      <p className="mt-6 flex flex-wrap gap-4 text-sm"><Link className="text-primary" href="/settings">Settings</Link><Link className="text-primary" href="/favorites">Favorites</Link><Link className="text-primary" href="/calendar">Calendar</Link><Link className="text-primary" href="/dream-xi">Your Dream XI squads</Link></p>
      <form action={signOutAction} className="mt-8">
        <button
          type="submit"
          className="rounded-[var(--radius-control)] border border-border bg-elevated px-4 py-2 text-sm"
        >
          Sign out
        </button>
      </form>
    </main>
  );
}
