import type { ReactNode } from "react";
import Link from "next/link";
import { EntityImage } from "@/components/football/entity-image";
import type { MediaAssetDto } from "@/lib/media/read-models";
import type { loadCoach, loadPlayer } from "@/lib/football/people-centre";

const PLAYER_TABS = ["overview", "career", "statistics", "matches", "transfers", "achievements", "gallery"] as const;
const COACH_TABS = ["overview", "career", "record", "achievements", "gallery"] as const;

function tabHref(base: string, tab: string) {
  return tab === "overview" ? base : `${base}?tab=${tab}`;
}

function fact(label: string, value: string | null) {
  return <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">{label}</span>{value ?? "Not stored"}</p>;
}

export function PlayerProfile({ player, tab, transferRows = [], awardRows = [], favorite }: { player: NonNullable<Awaited<ReturnType<typeof loadPlayer>>>; tab: string; transferRows?: Array<{ id: string; type: string; date: string | null; amount: string | null; currency: string | null; undisclosed: boolean }>; awardRows?: Array<{ id: string; year: number | null; name: string; slug: string }>; favorite?: ReactNode }) {
  const current = PLAYER_TABS.includes(tab as never) ? tab : "overview";
  const base = `/players/${player.slug}`;
  const position = player.positions.map((item) => item.code.replaceAll("_", " ")).join(", ");
  const nationality = player.nationalities.map((item) => item.name).join(", ");
  return (
    <article className="space-y-5">
      <header className="rounded-3xl border border-border bg-card p-5">
        <div className="flex items-start gap-3">
          <EntityImage asset={player.asset} kind="player" name={player.name} size={72} fit="cover" />
          <div className="min-w-0">
            <p className="text-xs tracking-[0.14em] text-primary uppercase">Player</p>
            <h1 className="font-display text-3xl tracking-tight sm:text-4xl">{player.name}</h1>
            {player.fullName !== player.name ? <p className="text-sm text-muted">{player.fullName}</p> : null}
            <p className="mt-1 text-sm text-muted">{[position, nationality].filter(Boolean).join(" · ") || "Position and nationality are not stored"}</p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">{favorite}<p className="text-xs text-faint">{player.asset ? `Portrait: ${player.asset.attribution ?? player.asset.license}` : "No verified portrait is stored."} <Link className="text-primary" href={`/comparisons?kind=player&a=${player.slug}`}>Compare</Link> <Link className="text-primary" href={`/dream-xi/new?player=${player.slug}`}>Add to Dream XI</Link></p></div>
      </header>
      <nav className="flex gap-2 overflow-x-auto text-sm" aria-label="Player sections">
        {PLAYER_TABS.map((item) => <Link key={item} href={tabHref(base, item)} className={`shrink-0 rounded-full border px-3 py-1 capitalize ${current === item ? "border-primary bg-primary text-background" : "border-border"}`} aria-current={current === item ? "page" : undefined}>{item}</Link>)}
      </nav>
      {current === "overview" ? (
        <section className="grid gap-3 sm:grid-cols-2">
          {fact("Full name", player.fullName)}
          {fact("Nationality", nationality || null)}
          {fact("Position", position || null)}
          {fact("Date of birth", player.dateOfBirth ? `${player.dateOfBirth}${player.age != null ? ` · ${player.age}` : ""}` : null)}
          {fact("Birthplace", player.placeOfBirth)}
          {fact("Height", player.heightCm != null ? `${player.heightCm} cm` : null)}
          {fact("Weight", player.weightKg != null ? `${player.weightKg} kg` : null)}
          {fact("Preferred foot", player.preferredFoot)}
        </section>
      ) : null}
      {current === "career" ? <Career rows={player.career} /> : null}
      {current === "statistics" ? <Stats rows={player.stats} /> : null}
      {current === "matches" ? <p className="text-sm text-muted">No player match record is stored. Appearances are not calculated from club membership.</p> : null}
      {current === "transfers" ? transferRows.length === 0 ? <p className="text-sm text-muted">No transfer is stored. An observation date is not a transfer date, and a missing fee is not a free transfer.</p> : <ul className="space-y-2 text-sm">{transferRows.map((row) => <li key={row.id}><Link className="hover:text-primary" href={`/transfers/${row.id}`}>{row.date ?? "Date not stored"} · {row.type.replaceAll("_", " ")}</Link></li>)}</ul> : null}
      {current === "achievements" ? awardRows.length === 0 ? <p className="text-sm text-muted">No verified achievement is stored. <Link className="text-primary" href="/awards">Awards</Link></p> : <ul className="space-y-2 text-sm">{awardRows.map((row) => <li key={row.id}><Link className="hover:text-primary" href={`/awards/${row.slug}`}>{row.year ?? "Year not stored"} · {row.name}</Link></li>)}</ul> : null}
      {current === "gallery" ? <Gallery asset={player.asset} count={player.gallery.length} noun="portrait" /> : null}
    </article>
  );
}

function Career({ rows }: { rows: NonNullable<Awaited<ReturnType<typeof loadPlayer>>>["career"] }) {
  if (rows.length === 0) return <p className="text-sm text-muted">No club or national-team membership is stored.</p>;
  return (
    <div className="space-y-3">
      <p className="text-xs text-faint">An open membership is an observed record. It is not a confirmed current club, and its start date is not a transfer date.</p>
      <ol className="space-y-2 border-l border-border pl-4">
        {rows.map((row) => (
          <li key={row.id}>
            <Link className="font-medium hover:text-primary" href={row.kind === "national" ? `/national-teams/${row.slug}` : `/clubs/${row.slug}`}>{row.team}</Link>
            <p className="text-sm text-muted">{row.start}{row.end ? ` – ${row.end}` : " – open"}{row.number != null ? ` · shirt ${row.number}` : ""}{row.season ? ` · ${row.season}` : ""}{row.competition ? ` · ${row.competition}` : ""}</p>
            <p className="text-xs text-faint">{row.end ? "Recorded period" : "Observed membership. Not a confirmed current club."}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Stats({ rows }: { rows: NonNullable<Awaited<ReturnType<typeof loadPlayer>>>["stats"] }) {
  if (rows.length === 0) return <p className="text-sm text-muted">No player statistics are stored. Missing appearances, minutes, goals and assists are not shown as zero.</p>;
  return (
    <div className="overflow-x-auto rounded-2xl border border-border">
      <table className="w-full min-w-[36rem] text-left text-sm">
        <thead className="text-xs text-faint"><tr><th className="px-3 py-2">Competition</th><th className="px-3 py-2">Season</th><th className="px-3 py-2">Club</th><th className="px-3 py-2">Appearances</th><th className="px-3 py-2">Minutes</th><th className="px-3 py-2">Goals</th><th className="px-3 py-2">Assists</th></tr></thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={`${row.competition}-${row.season}-${index}`} className="border-t border-border">
              <td className="px-3 py-2">{row.competition ?? "Not stored"}</td>
              <td className="px-3 py-2">{row.season ?? "Not stored"}</td>
              <td className="px-3 py-2">{row.team ?? "Not stored"}</td>
              <td className="px-3 py-2">{row.appearances ?? "Not stored"}</td>
              <td className="px-3 py-2">{row.minutes ?? "Not stored"}</td>
              <td className="px-3 py-2">{row.goals ?? "Not stored"}</td>
              <td className="px-3 py-2">{row.assists ?? "Not stored"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CoachProfile({ coach, tab, favorite }: { coach: NonNullable<Awaited<ReturnType<typeof loadCoach>>>; tab: string; favorite?: ReactNode }) {
  const current = COACH_TABS.includes(tab as never) ? tab : "overview";
  const base = `/coaches/${coach.slug}`;
  const nationality = coach.nationalities.map((item) => item.name).join(", ");
  return (
    <article className="space-y-5">
      <header className="rounded-3xl border border-border bg-card p-5">
        <div className="flex items-start gap-3">
          <EntityImage asset={coach.asset} kind="coach" name={coach.name} size={72} fit="cover" />
          <div>
            <p className="text-xs tracking-[0.14em] text-gold uppercase">Coach</p>
            <h1 className="font-display text-3xl tracking-tight sm:text-4xl">{coach.name}</h1>
            {coach.fullName !== coach.name ? <p className="text-sm text-muted">{coach.fullName}</p> : null}
            <p className="mt-1 text-sm text-muted">{nationality || "Nationality is not stored"}</p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">{favorite}<p className="text-xs text-faint">{coach.asset ? `Portrait: ${coach.asset.attribution ?? coach.asset.license}` : "No verified portrait is stored."} <Link className="text-primary" href={`/comparisons?kind=coach&a=${coach.slug}`}>Compare</Link></p></div>
      </header>
      <nav className="flex gap-2 overflow-x-auto text-sm" aria-label="Coach sections">
        {COACH_TABS.map((item) => <Link key={item} href={tabHref(base, item)} className={`shrink-0 rounded-full border px-3 py-1 capitalize ${current === item ? "border-primary bg-primary text-background" : "border-border"}`} aria-current={current === item ? "page" : undefined}>{item}</Link>)}
      </nav>
      {current === "overview" ? (
        <section className="grid gap-3 sm:grid-cols-2">
          {fact("Full name", coach.fullName)}
          {fact("Nationality", nationality || null)}
          {fact("Date of birth", coach.dateOfBirth ? `${coach.dateOfBirth}${coach.age != null ? ` · ${coach.age}` : ""}` : null)}
          <AppointmentNote state={coach.state} />
        </section>
      ) : null}
      {current === "career" ? <Appointments coach={coach} /> : null}
      {current === "record" ? <Record rows={coach.records} /> : null}
      {current === "achievements" ? <p className="text-sm text-muted">No verified coaching achievement is stored. <Link className="text-primary" href="/awards">Awards</Link></p> : null}
      {current === "gallery" ? <Gallery asset={coach.asset} count={coach.gallery.length} noun="portrait" /> : null}
    </article>
  );
}

function AppointmentNote({ state }: { state: "overlapping" | "open" | "historical" }) {
  const text = state === "overlapping"
    ? "More than one appointment is open, so a current manager is not established."
    : state === "open"
      ? "An open appointment is stored. It is not a confirmed current manager."
      : "Stored appointments are historical.";
  return <p className={`rounded-2xl border border-border bg-card p-3 text-sm sm:col-span-2 ${state === "overlapping" ? "text-gold" : ""}`}>{text}</p>;
}

function Appointments({ coach }: { coach: NonNullable<Awaited<ReturnType<typeof loadCoach>>> }) {
  if (coach.appointments.length === 0) return <p className="text-sm text-muted">No appointment is stored.</p>;
  return (
    <div className="space-y-3">
      <AppointmentNote state={coach.state} />
      <ol className="space-y-2 border-l border-border pl-4">
        {coach.appointments.map((row) => (
          <li key={row.id}>
            <Link className="font-medium hover:text-primary" href={row.kind === "national" ? `/national-teams/${row.slug}` : `/clubs/${row.slug}`}>{row.team}</Link>
            <p className="text-sm text-muted">{row.role.replaceAll("_", " ")} · {row.start}{row.end ? ` – ${row.end}` : " – open"} · {row.kind === "national" ? "National team" : "Club"}</p>
            <p className="text-xs text-faint">{row.end ? "Historical appointment" : "Open appointment. Not a confirmed current manager."}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Record({ rows }: { rows: NonNullable<Awaited<ReturnType<typeof loadCoach>>>["records"] }) {
  if (rows.length === 0) return <p className="text-sm text-muted">No coaching record is stored. Club results are not counted as a coaching record.</p>;
  return (
    <div className="overflow-x-auto rounded-2xl border border-border">
      <table className="w-full min-w-[32rem] text-left text-sm">
        <thead className="text-xs text-faint"><tr><th className="px-3 py-2">Competition</th><th className="px-3 py-2">Season</th><th className="px-3 py-2">Matches</th><th className="px-3 py-2">Wins</th><th className="px-3 py-2">Draws</th><th className="px-3 py-2">Losses</th></tr></thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={`${row.competition}-${index}`} className="border-t border-border">
              <td className="px-3 py-2">{row.competition ?? "Not stored"}</td>
              <td className="px-3 py-2">{row.season ?? "Not stored"}</td>
              <td className="px-3 py-2">{row.played ?? "Not stored"}</td>
              <td className="px-3 py-2">{row.wins ?? "Not stored"}</td>
              <td className="px-3 py-2">{row.draws ?? "Not stored"}</td>
              <td className="px-3 py-2">{row.losses ?? "Not stored"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Gallery({ asset, count, noun }: { asset: { attribution: string | null; license: string | null } | null; count: number; noun: string }) {
  if (!asset || count === 0) return <p className="text-sm text-muted">No verified {noun} is stored.</p>;
  return <p className="text-sm text-muted">The verified {noun} is shown in the header. {asset.attribution ?? asset.license}. No further photograph is stored.</p>;
}

export function PersonCard({ href: target, name, detail, asset, kind }: { href: string; name: string; detail: string; asset: MediaAssetDto | null; kind: "player" | "coach" }) {
  return (
    <Link href={target} className="flex items-center gap-3 rounded-2xl border border-border bg-card px-3 py-3 hover:border-primary">
      <EntityImage asset={asset} kind={kind} name={name} size={48} fit="cover" />
      <span className="min-w-0"><span className="block truncate font-medium">{name}</span><span className="block truncate text-xs text-faint">{detail}</span></span>
    </Link>
  );
}
