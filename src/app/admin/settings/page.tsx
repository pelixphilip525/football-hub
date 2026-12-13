import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin/access";
import { AdminShell } from "@/components/admin/admin-shell";
import { executionContract } from "@/lib/admin/execution-contract";

export const instant = false;

const POLICIES = [
  "Production collection, media upload, and entity merges stay disabled.",
  "Administrator grants are previewed and are not written.",
  "The scheduler is not deployed.",
  "A future worker must run without Cursor or an AI API.",
  "Unknown quota or permission blocks schedule activation.",
];

export default async function AdminSettingsPage() {
  await connection();
  const access = await requireAdmin("/admin/settings");
  if (access !== "admin") return <main className="mx-auto max-w-lg px-4 py-16"><h1 className="font-display text-4xl">Settings</h1><p className="mt-3 text-sm text-muted">This account is not an administrator.</p></main>;
  const contract = executionContract();
  return (
    <AdminShell>
      <h1 className="font-display text-4xl">Administration settings</h1>
      <p className="mt-1 text-sm text-muted">These are execution policies, not account preferences. Nothing on this page is saved.</p>
      <ul className="mt-4 space-y-2 text-sm">{POLICIES.map((item) => <li key={item} className="rounded-2xl border border-border bg-card p-3">{item}</li>)}</ul>
      <p className="mt-4 text-sm">Contract: {contract.steps.join(" → ")}. Scheduler enabled: {contract.schedulerEnabled ? "yes" : "no"}.</p>
      <button className="mt-4 rounded-lg border border-border px-3 py-2 text-sm text-faint" type="button" disabled>Enable production execution</button>
    </AdminShell>
  );
}
