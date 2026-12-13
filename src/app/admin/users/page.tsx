import { connection } from "next/server";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin/access";
import { AdminShell } from "@/components/admin/admin-shell";
import { loadUsers } from "@/lib/admin/operations-read";

export const instant = false;

export default async function UsersPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await connection();
  const access = await requireAdmin("/admin/users");
  if (access !== "admin") return <main className="mx-auto max-w-lg px-4 py-16"><h1 className="font-display text-4xl">Users</h1><p className="mt-3 text-sm text-muted">This account is not an administrator.</p></main>;
  const query = await searchParams;
  const data = await loadUsers(query).catch(() => null);
  return (
    <AdminShell>
      <h1 className="font-display text-4xl">Users</h1>
      <p className="mt-1 text-sm text-muted">Neon stores application profiles. Supabase authentication accounts are not copied here, and this page does not query the authentication service.</p>
      <form className="mt-4 flex gap-2" method="get">
        <label className="flex-1 text-sm">Search profiles<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="q" defaultValue={query.q ?? ""} /></label>
        <button className="self-end rounded-lg bg-primary px-3 py-2 text-sm font-medium text-background" type="submit">Search</button>
      </form>
      {!data ? <p className="mt-4 text-sm text-danger">Profiles are unavailable.</p> : data.total === 0 ? <p className="mt-4 text-sm text-muted">No application profile is stored.</p> : (
        <ul className="mt-4 space-y-2 text-sm">{data.profiles.map((profile) => (
          <li key={profile.id}><Link className="text-primary" href={`/admin/users/${profile.id}`}>{profile.display_name || "Unnamed profile"}</Link> · {data.admins.includes(profile.supabase_user_id) ? "administrator" : "profile"}</li>
        ))}</ul>
      )}
      {data ? <p className="mt-3 text-sm text-faint">Stored profiles {data.total}. Administrator ids {data.admins.length}. <Link className="text-primary" href={`/admin/users?page=${data.window.page + 1}`}>Next page</Link></p> : null}
    </AdminShell>
  );
}
