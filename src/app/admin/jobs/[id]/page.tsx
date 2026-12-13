import { connection } from "next/server";
import Link from "next/link";
import { neon } from "@neondatabase/serverless";
import { requireAdmin } from "@/lib/admin/access";
import { AdminShell } from "@/components/admin/admin-shell";
import { publicCheckpoint } from "@/lib/admin/jobs";
import { getPooledDatabaseUrl } from "@/lib/db/urls";

export const instant = false;

export default async function JobDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const access = await requireAdmin(`/admin/jobs/${id}`);
  if (access !== "admin") return <main className="mx-auto max-w-lg px-4 py-16"><h1 className="font-display text-4xl">Job</h1><p className="mt-3 text-sm text-muted">This account is not an administrator.</p></main>;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return <AdminShell><p className="text-sm text-danger">That job id is not valid.</p></AdminShell>;
  const sql = neon(getPooledDatabaseUrl());
  const rows = await sql`
    select id::text as id, job_key, workload, status, retry_count, checkpoint_json, lease_owner
    from system.sync_jobs where id = ${id}::uuid limit 1
  ` as { id: string; job_key: string; workload: string; status: string; retry_count: number; checkpoint_json: unknown; lease_owner: string | null }[];
  const job = rows[0];
  if (!job) return <AdminShell><p className="text-sm text-muted">No job is stored for that id.</p><Link className="text-sm text-primary" href="/admin/jobs">Back to jobs</Link></AdminShell>;
  const runs = await sql`
    select id::text as id, status, started_at::text as started_at, finished_at::text as finished_at
    from system.job_runs where job_id = ${id}::uuid order by started_at desc limit 20
  ` as { id: string; status: string; started_at: string; finished_at: string | null }[];
  const checkpoint = publicCheckpoint(job.checkpoint_json);
  return (
    <AdminShell>
      <p className="text-sm"><Link className="text-primary" href="/admin/jobs">Jobs</Link></p>
      <h1 className="mt-2 font-display text-4xl">{job.workload}</h1>
      <p className="mt-1 text-sm">Status {job.status}. Retries {job.retry_count}. Lease {job.lease_owner ? "held" : "none"}.</p>
      <section className="mt-4 rounded-2xl border border-border bg-card p-4 text-sm">
        <h2 className="font-display text-2xl">Checkpoint</h2>
        <p className="mt-2 break-all text-muted">{checkpoint}</p>
      </section>
      <section className="mt-4">
        <h2 className="font-display text-2xl">History</h2>
        {runs.length === 0 ? <p className="mt-2 text-sm text-muted">No execution history is stored.</p> : (
          <ul className="mt-2 space-y-1 text-sm">{runs.map((run) => <li key={run.id}>{run.status} · {run.started_at}{run.finished_at ? ` → ${run.finished_at}` : ""}</li>)}</ul>
        )}
      </section>
      <button className="mt-4 rounded-lg border border-border px-3 py-2 text-sm text-faint" type="button" disabled>Cancel or resume on production</button>
    </AdminShell>
  );
}
