import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin/access";
import { AdminShell } from "@/components/admin/admin-shell";
import { loadProviderCentre } from "@/lib/admin/provider-centre";
import { loadPhase16A3LiveCheck, loadPhase16A3Report } from "@/lib/admin/phase16a3-report";
import { sharedAllowanceNote } from "@/lib/admin/credentials";

export const instant = false;

export default async function ProvidersPage() {
  await connection();
  const access = await requireAdmin("/admin/providers");
  if (access !== "admin") return <main className="mx-auto max-w-lg px-4 py-16"><h1 className="font-display text-4xl">Providers</h1><p className="mt-3 text-sm text-muted">This account is not an administrator.</p></main>;
  const data = await loadProviderCentre().catch(() => null);
  const report = loadPhase16A3Report();
  const live = loadPhase16A3LiveCheck();
  return (
    <AdminShell>
      <h1 className="font-display text-4xl">API providers</h1>
      <p className="mt-1 text-sm text-muted">Credential values stay on the server. This page does not call a provider or change records. A configured slot is not a verified credential unless a live check accepted that account. Extra keys in the same account were not called.</p>
      {live ? <p className="mt-3 text-sm">Live check {live.verifiedOn}: {live.requests.total} requests. Football-Data.org accepted: {live.footballDataAccepted ? "yes" : "no"}. API-Football plan: {live.apiFootballPlan ?? "not recorded"}. Provider daily limit {live.apiFootballDailyLimit ?? "not exposed"}. Provider per-minute limit {live.apiFootballMinuteLimit ?? "not exposed"}. The stored Football-Data.org daily figure is an internal safety budget, not a provider entitlement. Collection is disabled.</p> : null}
      {report ? <section className="mt-4 rounded-2xl border border-border bg-card p-4 text-sm"><h2 className="font-display text-2xl">Permissions</h2><p className="mt-1 text-muted">Checked {report.verifiedOn}. Live verification requests: {report.liveCalls}. Collection is {report.collectionExecution}. {report.coverageDefaults}</p><ul className="mt-3 space-y-1">{report.permissions.map((item) => <li key={item.provider}>{item.provider}: {item.status.replaceAll("_", " ")}. Storage {item.storage}.</li>)}</ul></section> : <p className="mt-4 text-sm text-danger">Provider permission report is unavailable.</p>}
      {!data ? <p className="mt-4 text-sm text-danger">Provider records are unavailable.</p> : (
        <div className="mt-5 space-y-5">
          <section className="grid gap-3 md:grid-cols-2">
            {data.providers.map((item) => (
              <article key={item.code} className="rounded-2xl border border-border bg-card p-4">
                <h2 className="font-display text-2xl">{item.name}</h2>
                <p className="text-xs text-faint">{item.registry}</p>
                <p className="mt-2 text-sm">Configured slots {item.configuredSlots}. Recorded slots {item.recordedSlots}. Production collection is disabled.</p>
                {item.capabilities.length === 0 ? <p className="mt-2 text-sm text-muted">No capability row is stored for this provider.</p> : (
                  <ul className="mt-2 space-y-1 text-sm">{item.capabilities.map((row) => <li key={row.operation}>{row.operation}: {row.status.replaceAll("_", " ")}</li>)}</ul>
                )}
              </article>
            ))}
          </section>
          <section className="overflow-x-auto rounded-2xl border border-border bg-card p-4">
            <h2 className="font-display text-2xl">Credential reconciliation</h2>
            <p className="mt-1 text-sm text-muted">Read-only. Records are not deleted and quotas are not reset.</p>
            <table className="mt-3 w-full text-left text-sm">
              <thead className="text-xs tracking-wide text-faint uppercase"><tr><th className="py-2">Provider</th><th>Reference</th><th>Class</th><th>Health</th></tr></thead>
              <tbody>
                {data.reconciliation.length === 0 ? <tr><td className="py-2 text-muted" colSpan={4}>No configured or recorded credential reference.</td></tr> : data.reconciliation.map((row) => (
                  <tr key={`${row.providerCode}-${row.envVar}`} className="border-t border-border"><td className="py-2">{row.providerCode}</td><td>{row.envVar}</td><td>{row.classification.replaceAll("_", " ")}</td><td>{row.health ?? "not recorded"}</td></tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className="rounded-2xl border border-border bg-elevated p-4">
            <h2 className="font-display text-2xl">Quotas</h2>
            <p className="mt-1 text-sm text-muted">{sharedAllowanceNote()} Stored remaining counts are internal reservations, not provider entitlements. Last successful request stored on the credential row: {data.lastSuccess ?? "not recorded"}. The 2026-12-12 live check is recorded separately. Rate windows stored: {data.rateWindows}. {data.cooldownReady ? `Cooldown column is available. Stored cooldown: ${data.cooldownUntil ?? "none"}.` : "Cooldown columns were not confirmed on this database."}</p>
            <ul className="mt-3 space-y-2 text-sm">
              {data.quotas.length === 0 ? <li>No quota group is stored.</li> : data.quotas.map((group) => (
                <li key={`${group.provider}-${group.name}`}>{group.provider} · {group.name} · reserved {group.reserved} · confirmed {group.confirmed} · remaining {group.remaining.state === "unknown" ? "unknown" : group.remaining.remaining} · shared {group.shared ? "yes" : "no"}</li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </AdminShell>
  );
}
