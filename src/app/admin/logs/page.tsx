import { connection } from "next/server";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin/access";
import { AdminShell } from "@/components/admin/admin-shell";
import { MISSING_AUDIT } from "@/lib/admin/operations";
import { loadLogs } from "@/lib/admin/operations-read";

export const instant = false;

export default async function LogsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await connection();
  const access = await requireAdmin("/admin/logs");
  if (access !== "admin") return <main className="mx-auto max-w-lg px-4 py-16"><h1 className="font-display text-4xl">Logs</h1><p className="mt-3 text-sm text-muted">This account is not an administrator.</p></main>;
  const query = await searchParams;
  const data = await loadLogs(query).catch(() => null);
  return (
    <AdminShell>
      <h1 className="font-display text-4xl">System logs</h1>
      <p className="mt-1 text-sm text-muted">Stored rows only. Secrets are redacted. A missing category means that journal is not durable.</p>
      <form className="mt-4" method="get">
        <label className="text-sm">Category<select className="mt-1 rounded-lg border border-border bg-background px-3 py-2" name="category" defaultValue={query.category ?? ""}><option value="">All</option><option>api</option><option>job</option><option>ingestion</option><option>quota</option><option>conflict</option><option>security</option><option>infrastructure</option></select></label>
        <button className="ml-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-background" type="submit">Filter</button>
      </form>
      {!data ? <p className="mt-4 text-sm text-danger">Logs are unavailable.</p> : (
        <>
          <p className="mt-3 text-sm">Quota rows today {data.usageRowsToday}. Stored conflicts {data.conflicts}.</p>
          {data.logs.length === 0 ? <p className="mt-3 text-sm text-muted">No system log row is stored for this filter.</p> : (
            <ul className="mt-3 space-y-2 text-sm">{data.logs.map((row) => <li key={row.id}>{row.created_at} · {row.level} · {row.category} · {row.message}</li>)}</ul>
          )}
          <h2 className="mt-5 font-display text-2xl">Job runs</h2>
          {data.jobs.length === 0 ? <p className="mt-2 text-sm text-muted">No job run is stored.</p> : <ul className="mt-2 text-sm">{data.jobs.map((job) => <li key={job.id}>{job.started_at} · {job.status}{job.error_message ? ` · ${job.error_message}` : ""}</li>)}</ul>}
          <p className="mt-3 text-sm"><Link className="text-primary" href={`/admin/logs?page=${data.window.page + 1}${query.category ? `&category=${query.category}` : ""}`}>Next page</Link></p>
        </>
      )}
      <section className="mt-5 rounded-2xl border border-border bg-elevated p-4 text-sm">
        <h2 className="font-display text-2xl">Missing audit storage</h2>
        <ul className="mt-2 list-disc pl-5">{MISSING_AUDIT.map((item) => <li key={item}>{item}</li>)}</ul>
      </section>
    </AdminShell>
  );
}
