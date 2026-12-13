import { connection } from "next/server";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin/access";
import { AdminShell } from "@/components/admin/admin-shell";
import { loadCoverage } from "@/lib/admin/coverage-read";
import { loadPhase16A3LiveCheck } from "@/lib/admin/phase16a3-report";

export const instant = false;

function denial() {
  return <main className="mx-auto max-w-lg px-4 py-16"><h1 className="font-display text-4xl">Coverage</h1><p className="mt-3 text-sm text-muted">This account is not an administrator.</p></main>;
}

export default async function CoveragePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await connection();
  const access = await requireAdmin("/admin/coverage");
  if (access !== "admin") return denial();
  const query = await searchParams;
  const data = await loadCoverage(query).catch(() => null);
  const live = loadPhase16A3LiveCheck();
  return (
    <AdminShell>
      <h1 className="font-display text-4xl">Data coverage</h1>
      <p className="mt-1 text-sm text-muted">Stored records only. A percentage appears only when the denominator is a stored set. No scheduler is running.</p>
      {live ? <p className="mt-3 text-sm">The {live.verifiedOn} live check used {live.requests.total} requests and did not import football records. Football-Data.org fixtures and standings were live-verified for the Premier League and Primeira Liga only. API-Football rejected season 2025 on the free plan and returned one 2024 Saudi Pro League table. A missing coverage cell stays untested.</p> : null}
      <form className="mt-4 grid gap-3 rounded-2xl border border-border bg-card p-4 md:grid-cols-3" method="get">
        <label className="text-sm">Competition slug<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="competition" defaultValue={query.competition ?? ""} /></label>
        <label className="text-sm">Country<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="country" defaultValue={query.country ?? ""} /></label>
        <label className="text-sm">Season<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="season" defaultValue={query.season ?? ""} /></label>
        <label className="text-sm">Entity<select className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="entity" defaultValue={query.entity ?? ""}><option value="">Any</option><option>club</option><option>national</option><option>player</option><option>coach</option><option>stadium</option><option>competition</option></select></label>
        <label className="text-sm">Dataset<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="dataset" defaultValue={query.dataset ?? ""} /></label>
        <button className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-background" type="submit">Apply filter</button>
      </form>
      {!data ? <p className="mt-4 text-sm text-danger">Coverage records are unavailable.</p> : (
        <>
          <p className="mt-3 text-sm text-muted">Kickoffs {data.firstKickoff ?? "not recorded"} to {data.lastKickoff ?? "not recorded"}.</p>
          <section className="mt-4 grid gap-3 md:grid-cols-2">
            {data.rows.map((row) => (
              <article key={row.id} className="rounded-2xl border border-border bg-card p-4">
                <h2 className="font-display text-2xl">{row.label}</h2>
                <p className={row.state === "complete" ? "text-sm text-success" : row.state === "partial" ? "text-sm text-gold" : "text-sm text-muted"}>{row.state.replaceAll("_", " ")}</p>
                <p className="mt-2 text-sm">Stored {row.stored ?? "unknown"}. Missing {row.missing ?? "unknown"}.</p>
                {row.percent == null ? <p className="text-sm text-faint">No percentage. The expected total is unknown or the dataset is unsupported.</p> : (
                  <div className="mt-2 h-2 rounded-full bg-elevated"><div className="h-2 rounded-full bg-primary" style={{ width: `${row.percent}%` }} /></div>
                )}
                <p className="mt-2 text-sm text-muted">{row.collection}</p>
                {row.job ? <Link className="mt-2 inline-block text-sm text-primary" href={`/admin/jobs?kind=${row.job}`}>Open dry-run plan</Link> : null}
              </article>
            ))}
          </section>
          <section className="mt-5 rounded-2xl border border-border bg-elevated p-4 text-sm">
            <h2 className="font-display text-2xl">Provider mappings</h2>
            {data.mappings.length === 0 ? <p className="mt-2">No provider mapping is stored.</p> : <ul className="mt-2">{data.mappings.map((item) => <li key={item.provider}>{item.provider}: {item.count}</li>)}</ul>}
            <h2 className="mt-4 font-display text-2xl">Storage</h2>
            <p className="mt-1">SQL relation size is not Neon billable storage. R2 object bytes stored on assets: {data.mediaBytes ?? "unknown"}. Provider-reported billable usage is not available, and no free-tier capacity is claimed.</p>
            <ul className="mt-2">{data.relations.map((item) => <li key={`${item.schema}.${item.name}`}>{item.schema}.{item.name}: {item.bytes} bytes</li>)}</ul>
          </section>
        </>
      )}
    </AdminShell>
  );
}
