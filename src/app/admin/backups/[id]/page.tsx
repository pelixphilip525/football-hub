import { connection } from "next/server";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin/access";
import { AdminShell } from "@/components/admin/admin-shell";
import { recoveryPlan } from "@/lib/admin/operations";
import { listBackupRecords } from "@/lib/admin/operations-read";

export const instant = false;

export default async function BackupDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const access = await requireAdmin(`/admin/backups/${id}`);
  if (access !== "admin") return <main className="mx-auto max-w-lg px-4 py-16"><h1 className="font-display text-4xl">Backup</h1><p className="mt-3 text-sm text-muted">This account is not an administrator.</p></main>;
  const record = listBackupRecords().find((item) => item.id === id) ?? null;
  const plan = record ? recoveryPlan(record) : null;
  return (
    <AdminShell>
      <p className="text-sm"><Link className="text-primary" href="/admin/backups">Backups</Link></p>
      {!record || !plan ? <p className="mt-3 text-sm text-muted">No backup evidence is stored for that id.</p> : (
        <article className="mt-3 rounded-2xl border border-border bg-card p-4 text-sm">
          <h1 className="font-display text-3xl">{record.objectKey ?? record.id}</h1>
          <p className="mt-2">Recorded {record.recordedAt ?? "time unknown"}. Size {record.byteSize ?? "unknown"} bytes.</p>
          <p>Checksum {record.checksumVerified ? "verified" : "not verified"}. Restore {record.restoreVerified ? "verified" : "not verified"}.</p>
          <p className="break-all">Checksum {record.sha256 ?? "not recorded"}.</p>
          <p>Migration hashes {record.migrationHashes.length ? record.migrationHashes.join(", ") : "not recorded"}.</p>
          {record.reason ? <p className="mt-2 text-muted">{record.reason}</p> : null}
          <h2 className="mt-4 font-display text-2xl">Recovery plan</h2>
          <ul className="mt-2 list-disc pl-5">{plan.steps.map((step) => <li key={step}>{step}</li>)}</ul>
          <button className="mt-4 rounded-lg border border-border px-3 py-2 text-faint" type="button" disabled>Create a restore database</button>
        </article>
      )}
    </AdminShell>
  );
}
