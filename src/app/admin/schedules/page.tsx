import { connection } from "next/server";
import { requireAdmin } from "@/lib/admin/access";
import { AdminShell } from "@/components/admin/admin-shell";
import { COLLECTION_KINDS, scheduleDecision } from "@/lib/admin/jobs";
import { saveDisabledSchedule } from "@/lib/admin/schedule-actions";
import { listStoredSchedules } from "@/lib/admin/schedule-store";

export const instant = false;

const SCHEDULES = [
  "Live matches",
  "Match events and lineups",
  "Match statistics",
  "Upcoming fixtures",
  "Match results",
  "Standings",
  "Squads",
  "Transfers",
  "News",
  "Historical enrichment",
  "Missing media",
];

export default async function SchedulesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await connection();
  const access = await requireAdmin("/admin/schedules");
  if (access !== "admin") return <main className="mx-auto max-w-lg px-4 py-16"><h1 className="font-display text-4xl">Schedules</h1><p className="mt-3 text-sm text-muted">This account is not an administrator.</p></main>;
  const query = await searchParams;
  const stored = await listStoredSchedules().catch(() => null);
  const decision = query.frequency ? scheduleDecision({
    frequencyMinutes: Number(query.frequency),
    timeZone: query.timeZone || "UTC",
    requestBudget: Number(query.requestBudget),
    runsAlreadyPlanned: Number(query.overlap || 0),
    dailyLimit: query.dailyLimit === "" || query.dailyLimit == null ? null : Number(query.dailyLimit),
    permissionKnown: query.permission === "known",
  }) : null;
  return (
    <AdminShell>
      <h1 className="font-display text-4xl">Schedules</h1>
      <p className="mt-1 text-sm text-muted">Stored schedules stay disabled. No scheduler is running, and production schedule creation stays blocked.</p>
      {stored ? <ul className="mt-4 space-y-1 text-sm">{stored.length === 0 ? <li>No schedule is stored. Schedule storage is available.</li> : stored.map((item) => <li key={item.name}>{item.name}: every {item.frequency_minutes} minutes, {item.time_zone}, budget {item.request_budget}, {item.enabled ? "enabled" : "disabled"}.</li>)}</ul> : <p className="mt-4 text-sm text-danger">Schedule storage is unavailable.</p>}
      <form className="mt-5 grid gap-3 rounded-2xl border border-border bg-card p-4 md:grid-cols-2" action={saveDisabledSchedule}>
        <label className="text-sm">Name<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="name" required maxLength={80} /></label>
        <label className="text-sm">Frequency in minutes<select className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="frequency"><option value="15">15</option><option value="5">5</option><option value="60">60</option><option value="360">360</option><option value="1440">1440</option></select></label>
        <label className="text-sm">Timezone<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="timeZone" defaultValue="UTC" /></label>
        <label className="text-sm">Request budget<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="requestBudget" type="number" min={1} max={500} defaultValue={10} /></label>
        <button className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-background" type="submit">Save disabled schedule</button>
      </form>
      {query.notice ? <p className="mt-3 text-sm text-muted">{query.notice === "saved-disabled" ? "The schedule was stored disabled." : query.notice === "already-disabled" ? "That name is already stored and was left disabled." : query.notice === "production-disabled" ? "Production schedule creation stays disabled." : query.notice === "left-unchanged" ? "An existing schedule was left unchanged." : query.notice}</p> : null}
      <ul className="mt-4 grid gap-2 sm:grid-cols-2">
        {SCHEDULES.map((item) => {
          const kind = COLLECTION_KINDS.find((entry) => item.toLowerCase().includes(entry.label.toLowerCase().split(" ")[0]!.toLowerCase()));
          return <li key={item} className="rounded-2xl border border-border bg-card p-3 text-sm">{item}<span className="mt-1 block text-faint">{kind?.state ?? "disabled"}</span></li>;
        })}
      </ul>
      <form className="mt-5 grid gap-3 rounded-2xl border border-border bg-elevated p-4 md:grid-cols-2" method="get">
        <label className="text-sm">Frequency in minutes<select className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="frequency"><option value="15">15</option><option value="5">5</option><option value="60">60</option><option value="360">360</option><option value="1440">1440</option><option value="0.25">0.25</option></select></label>
        <label className="text-sm">Timezone<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="timeZone" defaultValue="UTC" /></label>
        <label className="text-sm">Request budget<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="requestBudget" type="number" min={1} max={500} defaultValue={10} /></label>
        <label className="text-sm">Overlapping runs already planned<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="overlap" type="number" min={0} max={100} defaultValue={0} /></label>
        <label className="text-sm">Known daily allowance<input className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="dailyLimit" placeholder="Leave empty when unknown" /></label>
        <label className="text-sm">Permission<select className="mt-1 w-full rounded-lg border border-border bg-background px-3 py-2" name="permission"><option value="unknown">Unknown</option><option value="known">Known</option></select></label>
        <button className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-background" type="submit">Check schedule</button>
      </form>
      {decision ? <p className={`mt-4 text-sm ${decision.ok ? "text-gold" : "text-danger"}`}>{decision.ok ? `${decision.reason} Estimated requests ${decision.estimated}.` : decision.reason}</p> : null}
      <button className="mt-4 rounded-lg border border-border px-3 py-2 text-sm text-faint" type="button" disabled>Activate scheduler</button>
    </AdminShell>
  );
}
