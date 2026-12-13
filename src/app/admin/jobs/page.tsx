import { connection } from "next/server";
import Link from "next/link";
import { neon } from "@neondatabase/serverless";
import { requireAdmin } from "@/lib/admin/access";
import { AdminShell } from "@/components/admin/admin-shell";
import { COLLECTION_KINDS, parseJobPlan, productionExecutionDecision } from "@/lib/admin/jobs";
import { executionContract } from "@/lib/admin/execution-contract";
import { getPooledDatabaseUrl } from "@/lib/db/urls";

export const instant = false;

export default async function JobsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await connection();
  const access = await requireAdmin("/admin/jobs");
  if (access !== "admin") return <main className="mx-auto max-w-lg px-4 py-16"><h1 className="font-display text-4xl">Jobs</h1><p className="mt-3 text-sm text-muted">This account is not an administrator.</p></main>;
  const query = await searchParams;
  const preview = query.kind ? parseJobPlan({
    kind: query.kind,
    competitionId: query.competitionId ?? "",
    season: query.season ?? "",
    from: query.from ?? "",
    to: query.to ?? "",
    provider: query.provider ?? "",
    requestBudget: Number(query.requestBudget),
    byteBudget: Number(query.byteBudget),
    concurrency: Number(query.concurrency),
  }) : null;
  const execution = productionExecutionDecision();
  const contract = executionContract();
  const sql = neon(getPooledDatabaseUrl());
  const jobs = await sql`select id::text as id, job_key, workload, status from system.sync_jobs order by created_at desc limit 50` as { id: string; job_key: string; workload: string; status: string }[];
  return (
    <AdminShell>
      <h1 className="font-display text-4xl">Collection jobs</h1>
      <p className="mt-1 text-sm text-muted">Plans stay dry-run. Production execution is {execution.reason.replaceAll("_", " ")}.</p>
      <form className="mt-5 grid gap-3 rounded-2xl border border-border bg-card p-4 md:grid-cols-2" method="get">
        <label className="text-sm">Collection<select className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="kind">{COLLECTION_KINDS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        <label className="text-sm">Provider<select className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="provider"><option>api_football</option><option>football_data</option><option>wikidata</option><option>wikimedia_commons</option><option>openfootball</option><option>statsbomb</option></select></label>
        <label className="text-sm">Competition id<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="competitionId" aria-label="Competition id" /></label>
        <label className="text-sm">Season<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="season" placeholder="2026/27" /></label>
        <label className="text-sm">From<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="from" type="date" required /></label>
        <label className="text-sm">To<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="to" type="date" required /></label>
        <label className="text-sm">Request budget<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="requestBudget" type="number" min={1} max={500} defaultValue={10} /></label>
        <label className="text-sm">Byte budget<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="byteBudget" type="number" min={1} max={50000000} defaultValue={1000000} /></label>
        <label className="text-sm">Concurrency<select className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="concurrency"><option value="1">1</option><option value="2">2</option></select></label>
        <button className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-background" type="submit">Preview dry-run plan</button>
      </form>
      {preview ? (
        <section className="mt-4 rounded-2xl border border-border bg-elevated p-4 text-sm">
          {preview.ok ? (
            <>
              <p className={preview.plan.state === "dry-run" ? "text-gold" : "text-danger"}>{preview.plan.state}</p>
              <p className="mt-1">{preview.plan.detail}</p>
              <p className="mt-1">Estimated requests {preview.plan.estimatedRequests}. {preview.plan.estimateNote}</p>
              <p className="mt-1">Prerequisites: {preview.plan.prerequisites.length ? preview.plan.prerequisites.join(", ") : "none"}.</p>
              <p className="mt-1">Scope {preview.plan.scope ?? "no persistent scope"}.</p>
              <button className="mt-3 rounded-lg border border-border px-3 py-2 text-faint" type="button" disabled>Queue on production</button>
            </>
          ) : <p className="text-danger">{preview.error}</p>}
        </section>
      ) : null}
      <section className="mt-5">
        <h2 className="font-display text-2xl">Stored jobs</h2>
        {jobs.length === 0 ? <p className="mt-2 text-sm text-muted">No collection job is stored.</p> : (
          <ul className="mt-2 space-y-1 text-sm">{jobs.map((job) => <li key={job.id}><Link className="text-primary" href={`/admin/jobs/${job.id}`}>{job.workload}</Link> · {job.status}</li>)}</ul>
        )}
      </section>
      <section className="mt-5 rounded-2xl border border-border bg-card p-4 text-sm">
        <h2 className="font-display text-2xl">Execution contract</h2>
        <p className="mt-2">{contract.steps.join(" → ")}</p>
        <p className="mt-1 text-muted">The same worker contract can later run from the CLI or a cloud worker. No scheduler is deployed. Cursor is not required for that future worker.</p>
      </section>
    </AdminShell>
  );
}
