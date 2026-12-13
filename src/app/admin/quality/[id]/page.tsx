import { connection } from "next/server";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin/access";
import { AdminShell } from "@/components/admin/admin-shell";
import { previewResolution } from "@/lib/admin/quality";
import { loadConflict, loadQuality } from "@/lib/admin/quality-read";

export const instant = false;

export default async function QualityDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  await connection();
  const { id } = await params;
  const query = await searchParams;
  const access = await requireAdmin(`/admin/quality/${id}`);
  if (access !== "admin") return <main className="mx-auto max-w-lg px-4 py-16"><h1 className="font-display text-4xl">Quality</h1><p className="mt-3 text-sm text-muted">This account is not an administrator.</p></main>;
  const conflict = /^[0-9a-f-]{36}$/i.test(id) ? await loadConflict(id) : null;
  const report = conflict ? null : await loadQuality().catch(() => null);
  const issue = report?.issues.find((item) => item.id === id) ?? null;
  const preview = query.action ? previewResolution({ action: query.action, survivingId: query.survivingId, sourceId: query.sourceId }) : null;
  return (
    <AdminShell>
      <p className="text-sm"><Link className="text-primary" href="/admin/quality">Data quality</Link></p>
      {!conflict && !issue ? <p className="mt-3 text-sm text-muted">No issue is stored for that id.</p> : (
        <article className="mt-3 rounded-2xl border border-border bg-card p-4 text-sm">
          <h1 className="font-display text-4xl">{conflict ? conflict.entity_kind : issue?.id.replaceAll("-", " ")}</h1>
          {conflict ? (
            <>
              <p className="mt-2">Status {conflict.status}. Field {conflict.field_name ?? "not recorded"}.</p>
              <p>Providers {conflict.left_provider ?? "none"} and {conflict.right_provider ?? "none"}.</p>
              <p className="mt-2 break-all">Left {conflict.leftValue}</p>
              <p className="break-all">Right {conflict.rightValue}</p>
              <p>Resolution {conflict.resolution ?? "none recorded"}.</p>
            </>
          ) : <p className="mt-2">{issue?.severity}. Count {issue?.count}. {issue?.detail}</p>}
          <p className="mt-3 text-muted">Dependent references stay unchanged. A future merge would need the reversible proposal service and would still require a separate approval.</p>
          <form className="mt-4 grid gap-2" method="get">
            <label>Proposed action<select className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="action"><option>identity_merge</option><option>provider_mapping</option><option>record_correction</option><option>dismissal</option><option>verification</option><option>media_association</option></select></label>
            <label>Surviving id<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="survivingId" /></label>
            <label>Source id<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="sourceId" /></label>
            <button className="rounded-lg bg-primary px-3 py-2 font-medium text-background" type="submit">Preview resolution</button>
          </form>
          {preview ? <p className={`mt-3 ${preview.ok ? "text-gold" : "text-danger"}`}>{preview.ok ? `${preview.reversibleWriter} ${preview.impact}` : preview.error}</p> : null}
          <button className="mt-3 rounded-lg border border-border px-3 py-2 text-faint" type="button" disabled>Apply on production</button>
        </article>
      )}
    </AdminShell>
  );
}
