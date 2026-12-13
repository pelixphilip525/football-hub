import { connection } from "next/server";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin/access";
import { AdminShell } from "@/components/admin/admin-shell";
import { loadQuality } from "@/lib/admin/quality-read";

export const instant = false;

export default async function QualityPage() {
  await connection();
  const access = await requireAdmin("/admin/quality");
  if (access !== "admin") return <main className="mx-auto max-w-lg px-4 py-16"><h1 className="font-display text-4xl">Quality</h1><p className="mt-3 text-sm text-muted">This account is not an administrator.</p></main>;
  const data = await loadQuality().catch(() => null);
  return (
    <AdminShell>
      <h1 className="font-display text-4xl">Data quality</h1>
      <p className="mt-1 text-sm text-muted">Suspected candidates stay separate from confirmed conflicts. No production merge or dismissal runs from this page.</p>
      {!data ? <p className="mt-4 text-sm text-danger">Quality records are unavailable.</p> : (
        <>
          <section className="mt-4 grid gap-3 md:grid-cols-2">
            {data.issues.map((issue) => (
              <article key={issue.id} className="rounded-2xl border border-border bg-card p-4">
                <h2 className="font-display text-2xl">{issue.id.replaceAll("-", " ")}</h2>
                <p className={issue.severity === "confirmed" ? "text-sm text-danger" : "text-sm text-gold"}>{issue.severity}</p>
                <p className="mt-2 text-sm">Count {issue.count}. {issue.detail}</p>
                <Link className="mt-2 inline-block text-sm text-primary" href={`/admin/quality/${issue.id}`}>Review</Link>
              </article>
            ))}
          </section>
          <section className="mt-5 overflow-x-auto rounded-2xl border border-border bg-elevated p-4">
            <h2 className="font-display text-2xl">Stored conflicts</h2>
            {data.conflicts.length === 0 ? <p className="mt-2 text-sm">No conflict row is stored.</p> : (
              <ul className="mt-2 space-y-2 text-sm">{data.conflicts.map((item) => (
                <li key={item.id}><Link className="text-primary" href={`/admin/quality/${item.id}`}>{item.entityKind}</Link> · {item.status} · {item.fieldName ?? "field not recorded"}</li>
              ))}</ul>
            )}
          </section>
        </>
      )}
    </AdminShell>
  );
}
