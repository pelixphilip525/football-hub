import { connection } from "next/server";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin/access";
import { AdminShell } from "@/components/admin/admin-shell";
import { planAdminChange } from "@/lib/admin/operations";
import { loadUser, loadUsers } from "@/lib/admin/operations-read";

export const instant = false;

export default async function UserDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  await connection();
  const { id } = await params;
  const query = await searchParams;
  const access = await requireAdmin(`/admin/users/${id}`);
  if (access !== "admin") return <main className="mx-auto max-w-lg px-4 py-16"><h1 className="font-display text-4xl">User</h1><p className="mt-3 text-sm text-muted">This account is not an administrator.</p></main>;
  const profile = await loadUser(id);
  const directory = await loadUsers({});
  const preview = query.action === "grant" || query.action === "revoke"
    ? planAdminChange({ action: query.action, targetId: query.targetId || profile?.supabase_user_id || "", currentIds: directory.admins, actorIsAdmin: true })
    : null;
  return (
    <AdminShell>
      <p className="text-sm"><Link className="text-primary" href="/admin/users">Users</Link></p>
      {!profile ? <p className="mt-3 text-sm text-muted">No application profile is stored for that id.</p> : (
        <article className="mt-3 rounded-2xl border border-border bg-card p-4 text-sm">
          <h1 className="font-display text-4xl">{profile.display_name || "Unnamed profile"}</h1>
          <p className="mt-2">Application profile. Authentication account is separate and was not loaded.</p>
          <p>Timezone {profile.timezone ?? "not recorded"}.</p>
          <p>Administrator {directory.admins.includes(profile.supabase_user_id) ? "yes" : "no"}.</p>
          <form className="mt-4 flex gap-2" method="get">
            <input name="targetId" type="hidden" value={profile.supabase_user_id} />
            <button className="rounded-lg border border-border px-3 py-2" name="action" value="grant" type="submit">Preview grant</button>
            <button className="rounded-lg border border-border px-3 py-2" name="action" value="revoke" type="submit">Preview revoke</button>
          </form>
          {preview ? <p className={`mt-3 ${preview.ok ? "text-gold" : "text-danger"}`}>{preview.ok ? `${preview.reason} Nothing was written.` : preview.reason}</p> : null}
        </article>
      )}
    </AdminShell>
  );
}
