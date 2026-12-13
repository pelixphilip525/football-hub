import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin/access";
import { AdminShell } from "@/components/admin/admin-shell";
import { loadInfrastructure } from "@/lib/admin/operations-read";

export const instant = false;

export default async function InfrastructurePage() {
  await connection();
  const access = await requireAdmin("/admin/infrastructure");
  if (access !== "admin") return <main className="mx-auto max-w-lg px-4 py-16"><h1 className="font-display text-4xl">Infrastructure</h1><p className="mt-3 text-sm text-muted">This account is not an administrator.</p></main>;
  const data = await loadInfrastructure().catch(() => null);
  return (
    <AdminShell>
      <h1 className="font-display text-4xl">Infrastructure</h1>
      <p className="mt-1 text-sm text-muted">Configuration is shown as present or absent. Secret values are not shown. Production execution stays disabled.</p>
      {!data ? <p className="mt-4 text-sm text-danger">Infrastructure evidence is unavailable.</p> : (
        <div className="mt-4 space-y-4 text-sm">
          <section className="rounded-2xl border border-border bg-card p-4">
            <p>Database configured: {data.summary.databaseConfigured ? "yes" : "no"}.</p>
            <p>Authentication configured: {data.summary.supabaseConfigured ? "yes" : "no"}.</p>
            <p>Object storage configured: {data.summary.r2Configured ? "yes" : "no"}.</p>
            <p>Sync flag: {data.summary.syncEnabled ? "enabled in configuration" : "disabled"}.</p>
            <p>SQL size {data.sqlBytes ?? "unavailable"} bytes. This is not billable storage.</p>
            <p>Migrations {data.migrations ?? "unavailable"} of {data.expectedMigrations}. Pending {data.pendingMigration ?? "none"}.</p>
            <p>Backup evidence {data.backupFreshness}. Capacity evidence {data.capacityFreshness}. Neither is a live quota reading.</p>
            <p>Worker {data.worker}. Scheduler {data.scheduler}. Production execution {data.productionExecution}.</p>
          </section>
          <section className="rounded-2xl border border-border bg-elevated p-4">
            <h2 className="font-display text-2xl">Execution</h2>
            <ul className="mt-2">{data.operational.map((item) => <li key={item.name}>{item.name}: {item.state}. {item.detail}</li>)}</ul>
          </section>
        </div>
      )}
    </AdminShell>
  );
}
