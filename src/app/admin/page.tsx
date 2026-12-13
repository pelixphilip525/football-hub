import type { Metadata } from "next";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { decideAdmin } from "@/lib/admin/access";
import { AdminShell } from "@/components/admin/admin-shell";
import { loadAdminSnapshot, infrastructureSummary, operationalLines, blockerLines, type CountState } from "@/lib/admin/overview";

export const instant = false;
export const metadata: Metadata = { title: "Administration", robots: { index: false, follow: false } };

const LABELS: [string, string][] = [
  ["countries", "Countries"],
  ["regions", "Regions"],
  ["competitions", "Competitions"],
  ["seasons", "Seasons"],
  ["clubs", "Clubs"],
  ["nations", "National teams"],
  ["players", "Players"],
  ["coaches", "Coaches"],
  ["stadiums", "Stadiums"],
  ["matches", "Matches"],
  ["events", "Match events"],
  ["lineups", "Lineups"],
  ["standings", "Official standings"],
  ["playerStats", "Player statistics"],
  ["coachStats", "Coach statistics"],
  ["transfers", "Transfers"],
  ["news", "News"],
  ["awards", "Awards"],
  ["trophies", "Trophies"],
  ["milestones", "Historical records"],
  ["rivalries", "Rivalries"],
  ["champions", "Champions"],
];

function textOf(item: CountState | undefined) {
  if (!item || item.state === "unavailable") return "Unavailable";
  if (item.state === "unsupported") return "Unsupported";
  return new Intl.NumberFormat("en-GB").format(item.value ?? 0);
}

function tone(state: string) {
  if (state === "completed" || state === "checksum-verified" || state === "clean-restore-verified") return "text-success";
  if (state === "dry-run" || state === "disabled") return "text-gold";
  return "text-danger";
}

export default async function AdminOverviewPage() {
  await connection();
  const access = await decideAdmin();
  if (access === "guest") redirect("/auth/sign-in?next=/admin");
  if (access !== "admin") {
    return (
      <main className="mx-auto max-w-lg px-4 py-16">
        <h1 className="font-display text-4xl">Administration</h1>
        <p className="mt-3 text-sm text-muted">This account is not an administrator.</p>
      </main>
    );
  }
  const [snapshot, infra] = await Promise.all([
    loadAdminSnapshot().catch(() => null),
    Promise.resolve(infrastructureSummary()),
  ]);
  const operations = operationalLines({
    news: snapshot?.counts.news,
    schedules: snapshot?.schedules,
    enabledSchedules: snapshot?.enabledSchedules ?? null,
    cleanRestoreVerified: infra.cleanRestore.verified,
  });
  const blockers = blockerLines({
    pendingMigration: snapshot?.pendingMigration ?? null,
    postMigrationBackupTaken: infra.postMigrationBackup.taken,
    officialStandings: snapshot?.counts.standings?.value ?? null,
  });
  return (
    <AdminShell>
    <div className="space-y-6">
      <header>
        <h1 className="font-display text-4xl tracking-tight">Overview</h1>
        <p className="mt-1 text-sm text-muted">Stored records and configuration only. Counts refresh at most once a minute.</p>
      </header>
      {snapshot ? (
        <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {LABELS.map(([key, label]) => (
            <article key={key} className="rounded-2xl border border-border bg-card p-4">
              <p className="text-xs tracking-wide text-faint uppercase">{label}</p>
              <p className="mt-2 font-display text-3xl">{textOf(snapshot.counts[key])}</p>
              <p className="text-xs text-muted">{snapshot.counts[key]?.state === "stored" && snapshot.counts[key]?.value === 0 ? "Zero stored records" : snapshot.counts[key]?.state ?? "Unavailable"}</p>
            </article>
          ))}
        </section>
      ) : <p className="text-sm text-danger">System counts are unavailable.</p>}
      <section className="rounded-2xl border border-border bg-card p-4">
        <h2 className="font-display text-2xl">Infrastructure</h2>
        <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          <div>Database configured <span className={infra.databaseConfigured ? "text-success" : "text-danger"}>{infra.databaseConfigured ? "Yes" : "No"}</span></div>
          <div>Supabase configured <span className={infra.supabaseConfigured ? "text-success" : "text-danger"}>{infra.supabaseConfigured ? "Yes" : "No"}</span></div>
          <div>R2 configured <span className={infra.r2Configured ? "text-success" : "text-danger"}>{infra.r2Configured ? "Yes" : "No"}</span></div>
          <div>SQL database size <span className="text-foreground">{snapshot?.sqlBytes == null ? "Unavailable" : `${snapshot.sqlBytes.toLocaleString("en-GB")} bytes`}</span></div>
          <div className="sm:col-span-2 text-muted">SQL size is not Neon billable storage. The last accepted console reading is {infra.capacity.measuredAt ?? "not recorded"} and is not a live free-tier quota.</div>
          <div>Applied migrations <span>{snapshot?.migrationCount ?? "Unavailable"} of {snapshot?.expectedMigrations ?? "unknown"}</span></div>
          <div>Pending migration <span className={snapshot?.pendingMigration ? "text-gold" : "text-success"}>{snapshot?.pendingMigration ?? "None recorded"}</span></div>
          <div>Administrators <span>{snapshot?.adminCount ?? "Unavailable"}</span></div>
          <div>Schedules stored <span>{snapshot?.schedules?.state === "stored" ? `${snapshot.schedules.value ?? 0}, ${snapshot.enabledSchedules ?? 0} enabled` : "Unavailable"}</span></div>
          <div>Media author column <span className={snapshot?.mediaAuthor ? "text-success" : "text-gold"}>{snapshot?.mediaAuthor ? "Available" : "Not confirmed"}</span></div>
          <div>Media license URL column <span className={snapshot?.mediaLicenseUrl ? "text-success" : "text-gold"}>{snapshot?.mediaLicenseUrl ? "Available" : "Not confirmed"}</span></div>
          <div>Credential cooldown column <span className={snapshot?.credentialCooldown ? "text-success" : "text-gold"}>{snapshot?.credentialCooldown ? "Available" : "Not confirmed"}</span></div>
          <div>Credential last success column <span className={snapshot?.credentialLastSuccess ? "text-success" : "text-gold"}>{snapshot?.credentialLastSuccess ? "Available" : "Not confirmed"}</span></div>
          <div className="sm:col-span-2">Pre-migration dump <span className="font-mono text-xs">{infra.cleanRestore.sha256 ?? "not recorded"}</span></div>
          <div>Clean restore <span className={infra.cleanRestore.verified ? "text-success" : "text-gold"}>{infra.cleanRestore.verified ? "Verified" : "Not verified"}</span></div>
          <div>Post-migration backup <span className="text-gold">{infra.postMigrationBackup.taken ? "Taken" : "Not taken"}</span></div>
          <div className="sm:col-span-2">Post-import dump <span className="font-mono text-xs">{infra.postImportRecovery.sha256 ?? "not recorded"}</span></div>
          <div>Post-import restore <span className={infra.postImportRecovery.verified ? "text-success" : "text-gold"}>{infra.postImportRecovery.verified ? "Verified" : "Not verified"}</span></div>
          <div>Post-import database <span>{infra.postImportRecovery.database ?? "Not created"}</span></div>
          <div className="sm:col-span-2">Post-repair dump <span className="font-mono text-xs">{infra.postRepairRecovery.sha256 ?? "not recorded"}</span></div>
          <div>Post-repair restore <span className={infra.postRepairRecovery.verified ? "text-success" : "text-gold"}>{infra.postRepairRecovery.verified ? "Verified" : "Not verified"}</span></div>
          <div>Post-repair database <span>{infra.postRepairRecovery.database ?? "Not created"}</span></div>
        </dl>
      </section>
      <section className="rounded-2xl border border-border bg-elevated p-4">
        <h2 className="font-display text-2xl">Providers</h2>
        <p className="mt-1 text-sm text-muted">Credential editing is disabled. Slot counts only. Configured env slots: {infra.credentialSlots}. API-Football {infra.apiFootballSlots}. Football-Data.org {infra.footballDataSlots}.</p>
        {snapshot?.providers.length ? <ul className="mt-3 space-y-1 text-sm">{snapshot.providers.map((item) => <li key={item.provider}>{item.provider}: {item.recordedSlots} recorded, {item.enabledSlots} enabled</li>)}</ul> : <p className="mt-3 text-sm text-muted">No credential row is stored.</p>}
        <ul className="mt-3 space-y-1 text-xs text-muted">
          {infra.capabilities.map((item) => <li key={`${item.provider}-${item.operation}`}>{item.provider} · {item.operation} · {item.status.replaceAll("_", " ")}</li>)}
        </ul>
      </section>
      <section className="rounded-2xl border border-border bg-card p-4">
        <h2 className="font-display text-2xl">Operations</h2>
        <p className="mt-1 text-sm text-muted">Collection jobs stored: {snapshot?.jobs.reduce((sum, job) => sum + job.count, 0) ?? "unavailable"}. Latest successful run: {snapshot?.latestSuccess ?? "none stored"}. Profiles: {snapshot?.profiles ?? "unavailable"}. Media assets: {snapshot?.mediaAssets ?? "unavailable"}. Data conflicts: {snapshot?.conflicts ?? "unavailable"}.</p>
        <ul className="mt-3 space-y-2 text-sm">
          {operations.map((item) => <li key={item.name}><span className={tone(item.state)}>{item.state}</span> · {item.name}. {item.detail}</li>)}
          <li><span className={snapshot?.pendingMigration ? "text-gold" : "text-success"}>{snapshot?.pendingMigration ? "pending" : "applied"}</span> · Pending migrations. {snapshot?.pendingMigration ?? "The stored migration count matches the journal."}</li>
        </ul>
      </section>
      <section className="rounded-2xl border border-border bg-card p-4">
        <h2 className="font-display text-2xl">Outstanding issues</h2>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted">{blockers.map((item) => <li key={item}>{item}</li>)}</ul>
      </section>
    </div>
    </AdminShell>
  );
}
