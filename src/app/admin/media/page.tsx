import { connection } from "next/server";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin/access";
import { AdminShell } from "@/components/admin/admin-shell";
import { MEDIA_CATEGORIES, mediaCollectionPlan } from "@/lib/admin/media-library";
import { SecureAssetPreview } from "@/components/admin/secure-preview";
import { loadMediaLibrary, loadMediaResumeCount } from "@/lib/admin/media-read";

export const instant = false;

export default async function MediaAdminPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await connection();
  const access = await requireAdmin("/admin/media");
  if (access !== "admin") return <main className="mx-auto max-w-lg px-4 py-16"><h1 className="font-display text-4xl">Media</h1><p className="mt-3 text-sm text-muted">This account is not an administrator.</p></main>;
  const query = await searchParams;
  const data = await loadMediaLibrary(query).catch(() => null);
  const plan = query.plan ? mediaCollectionPlan(query.plan) : null;
  const resumeRows = await loadMediaResumeCount().catch(() => null);
  return (
    <AdminShell>
      <h1 className="font-display text-4xl">Media library</h1>
      <p className="mt-1 text-sm text-muted">Previews use the existing media route. Private object URLs are not shown. Production collection is disabled.</p>
      <form className="mt-4 grid gap-3 rounded-2xl border border-border bg-card p-4 md:grid-cols-3" method="get">
        <label className="text-sm">Search<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="q" defaultValue={query.q ?? ""} /></label>
        <label className="text-sm">Category<select className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="category" defaultValue={query.category ?? ""}><option value="">All</option>{MEDIA_CATEGORIES.map((item) => <option key={item}>{item}</option>)}</select></label>
        <button className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-background" type="submit">Filter</button>
      </form>
      {!data ? <p className="mt-4 text-sm text-danger">Media records are unavailable.</p> : (
        <>
          <ul className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
            {data.categories.map((item) => <li key={item.category} className="rounded-xl border border-border bg-elevated px-3 py-2">{item.category}: {item.count} stored. {item.count === 0 ? "Missing for this category." : "Stored assets exist."}</li>)}
            <li className="rounded-xl border border-border bg-elevated px-3 py-2">Original design assets: no category is stored.</li>
          </ul>
          <p className="mt-3 text-sm">Linked stored entities: clubs {data.linked.clubs}, national teams {data.linked.nations}, players {data.linked.players}, coaches {data.linked.coaches}, stadiums {data.linked.stadiums}, competitions {data.linked.competitions}. Entities without a link use the public placeholder.</p>
          <section className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {data.assets.length === 0 ? <p className="text-sm text-muted">No asset matches this filter.</p> : data.assets.map((asset) => (
              <article key={asset.id} className="rounded-2xl border border-border bg-card p-3">
                {asset.preview ? <SecureAssetPreview className="h-24 w-24 rounded-lg object-contain" src={asset.preview} /> : <p className="text-sm text-faint">No verified preview</p>}
                <p className="mt-2 text-sm">{asset.category} · {asset.state}</p>
                <p className="text-xs text-muted">{asset.license ?? "license missing"} · {asset.byteSize ?? "size unknown"} bytes · checksum {asset.checksum}</p>
                <Link className="text-sm text-primary" href={`/admin/media/${asset.id}`}>Details</Link>
              </article>
            ))}
          </section>
          <p className="mt-3 text-sm"><Link className="text-primary" href={`/admin/media?page=${data.page.page + 1}${query.category ? `&category=${query.category}` : ""}`}>Next page</Link></p>
        </>
      )}
      <form className="mt-5 rounded-2xl border border-border bg-elevated p-4" method="get">
        <h2 className="font-display text-2xl">Collection plan</h2>
        <p className="mt-1 text-sm text-muted">Durable resume uses ingestion.sync_checkpoints. Stored media checkpoints: {resumeRows ?? "unavailable"}. Collection stays disabled.</p>
        <label className="mt-2 block text-sm">Plan<select className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="plan"><option>missing_media</option><option>identity_discovery</option><option>approved_enrichment</option><option>asset_refresh</option><option>failed_retry</option><option>checkpoint_resume</option><option>inventory_verification</option></select></label>
        <button className="mt-3 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-background" type="submit">Preview dry-run</button>
      </form>
      {plan ? <section className="mt-3 rounded-2xl border border-border bg-card p-4 text-sm">{plan.ok ? <><p>{plan.detail}</p><p className="mt-1">Identity discovery implemented: {plan.identityDiscoveryImplemented ? "yes" : "no"}.</p><p className="mt-1">Request budget {plan.requestBudget}. Byte budget {plan.byteBudget}. Concurrency {plan.concurrency}. {plan.storageImpact}</p><p className="mt-1">Checkpoint stored: {plan.checkpointStored ? "yes" : "no"}.</p><ul className="mt-2">{plan.permissions.map((item) => <li key={item.provider}>{item.provider}: {item.enabled ? "enabled" : "disabled"}, attribution {item.attribution}</li>)}</ul><button className="mt-3 rounded-lg border border-border px-3 py-2 text-faint" type="button" disabled>Run on production</button></> : <p className="text-danger">{plan.error}</p>}</section> : null}
    </AdminShell>
  );
}
