import { connection } from "next/server";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin/access";
import { AdminShell } from "@/components/admin/admin-shell";
import { listBackupRecords } from "@/lib/admin/operations-read";

export const instant = false;

export default async function BackupsPage() {
  await connection();
  const access = await requireAdmin("/admin/backups");
  if (access !== "admin") return <main className="mx-auto max-w-lg px-4 py-16"><h1 className="font-display text-4xl">Backups</h1><p className="mt-3 text-sm text-muted">This account is not an administrator.</p></main>;
  const records = listBackupRecords();
  return (
    <AdminShell>
      <h1 className="font-display text-4xl">Backups</h1>
      <p className="mt-1 text-sm text-muted">Recorded evidence only. This page does not create, delete, or restore a database.</p>
      {records.length === 0 ? <p className="mt-4 text-sm text-muted">No backup evidence file is stored.</p> : (
        <ul className="mt-4 space-y-2 text-sm">{records.map((item) => (
          <li key={item.id} className="rounded-2xl border border-border bg-card p-3">
            <Link className="text-primary" href={`/admin/backups/${item.id}`}>{item.objectKey ?? item.id}</Link>
            <p>{item.byteSize ?? "size unknown"} bytes · checksum {item.checksumVerified ? "verified" : "not verified"} · restore {item.restoreVerified ? "verified" : "not verified"}</p>
          </li>
        ))}</ul>
      )}
    </AdminShell>
  );
}
