import { connection } from "next/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { EntityImage } from "@/components/football/entity-image";
import type { MediaAssetDto } from "@/lib/media/read-models";
import { comparisonKind, shown } from "@/lib/football/comparison";
import { loadNamedTeams, loadTeamComparison } from "@/lib/football/comparison-centre";
import { loadStatisticsOptions } from "@/lib/football/statistics-centre";
import { loadPlayerAwards } from "@/lib/football/heritage-centre";
import { pairSlug, parsePairSlug } from "@/lib/football/head-to-head";
import { loadHeadToHead } from "@/lib/football/rivalry-centre";
import { loadCoach, loadPlayer } from "@/lib/football/people-centre";
import { loadStadium } from "@/lib/football/stadium-centre";
import { appointmentState } from "@/lib/football/team-centre";

export const instant = false;

function cell(label: string, left: string, right: string) {
  return <tr className="border-t border-border"><th className="px-3 py-2 text-left font-normal text-faint">{label}</th><td className="px-3 py-2">{left}</td><td className="px-3 py-2">{right}</td></tr>;
}

function number(value: number | null, digits = 0) {
  if (value == null) return "Not stored";
  return value.toLocaleString("en-GB", { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

export default async function ComparisonPage({ params, searchParams }: { params: Promise<{ kind: string; slug: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  await connection();
  const { kind: kindParam, slug } = await params;
  const kind = comparisonKind(kindParam);
  const pair = parsePairSlug(slug);
  if (!kind || !pair) notFound();
  const query = await searchParams;
  const now = new Date();
  if (kind === "player") return <PlayerCompare left={pair.left} right={pair.right} now={now} />;
  if (kind === "coach") return <CoachCompare left={pair.left} right={pair.right} now={now} />;
  if (kind === "stadium") return <StadiumCompare left={pair.left} right={pair.right} />;
  return <TeamCompare kind={kind} left={pair.left} right={pair.right} query={query} />;
}

async function PlayerCompare({ left, right, now }: { left: string; right: string; now: Date }) {
  const [a, b] = await Promise.all([loadPlayer(left, now), loadPlayer(right, now)]);
  if (!a || !b || a.id === b.id) notFound();
  const [awardsA, awardsB] = await Promise.all([loadPlayerAwards(a.id), loadPlayerAwards(b.id)]);
  const stat = (rows: typeof a.stats) => rows.length === 0 ? "Not stored" : rows.map((row) => `${row.season ?? "Season not stored"}: ${row.goals ?? "goals not stored"} goals, ${row.assists ?? "assists not stored"} assists, ${row.appearances ?? "appearances not stored"} appearances`).join("; ");
  return (
    <CompareFrame title={`${a.name} and ${b.name}`} kind="player" leftName={a.name} rightName={b.name} leftHref={`/players/${a.slug}`} rightHref={`/players/${b.slug}`} leftAsset={a.asset} rightAsset={b.asset} imageKind="player">
      <p className="text-xs text-faint">Only stored attributes are shown. A missing statistic is not zero. No overall winner is declared.</p>
      <MetricBars rows={[{ label: "Age", left: a.age, right: b.age }, { label: "Height", left: a.heightCm, right: b.heightCm }, { label: "Weight", left: a.weightKg, right: b.weightKg }]} />
      <table className="w-full text-sm"><tbody>
        {cell("Age", shown(a.age), shown(b.age))}
        {cell("Nationality", a.nationalities.map((item) => item.name).join(", ") || "Not stored", b.nationalities.map((item) => item.name).join(", ") || "Not stored")}
        {cell("Position", a.positions.map((item) => item.code.replaceAll("_", " ")).join(", ") || "Not stored", b.positions.map((item) => item.code.replaceAll("_", " ")).join(", ") || "Not stored")}
        {cell("Height", shown(a.heightCm), shown(b.heightCm))}
        {cell("Weight", shown(a.weightKg), shown(b.weightKg))}
        {cell("Preferred foot", shown(a.preferredFoot), shown(b.preferredFoot))}
        {cell("Recorded memberships", careerLabel(a.career), careerLabel(b.career))}
        {cell("Statistics", stat(a.stats), stat(b.stats))}
        {cell("Awards", awardsA.length === 0 ? "Not stored" : String(awardsA.length), awardsB.length === 0 ? "Not stored" : String(awardsB.length))}
      </tbody></table>
    </CompareFrame>
  );
}

async function CoachCompare({ left, right, now }: { left: string; right: string; now: Date }) {
  const [a, b] = await Promise.all([loadCoach(left, now), loadCoach(right, now)]);
  if (!a || !b || a.id === b.id) notFound();
  const label = (rows: typeof a.appointments) => {
    const state = appointmentState(rows.map((row) => ({ endDate: row.end })));
    if (rows.length === 0) return "Not stored";
    const names = rows.slice(0, 6).map((row) => row.team).join(", ");
    return `${names}. State: ${state}. An open appointment is not a confirmed current manager.`;
  };
  const recordLabel = (rows: typeof a.records) => rows.length === 0 ? "Not stored" : rows.map((row) => `${row.season ?? "Season not stored"}: ${row.played ?? "matches not stored"} matches, ${row.wins ?? "wins not stored"} wins`).join("; ");
  return (
    <CompareFrame title={`${a.name} and ${b.name}`} kind="coach" leftName={a.name} rightName={b.name} leftHref={`/coaches/${a.slug}`} rightHref={`/coaches/${b.slug}`} leftAsset={a.asset} rightAsset={b.asset} imageKind="coach">
      <p className="text-xs text-faint">Club results are not converted into a coaching record.</p>
      <table className="w-full text-sm"><tbody>
        {cell("Age", shown(a.age), shown(b.age))}
        {cell("Nationality", a.nationalities.map((item) => item.name).join(", ") || "Not stored", b.nationalities.map((item) => item.name).join(", ") || "Not stored")}
        {cell("Appointments", label(a.appointments), label(b.appointments))}
        {cell("Coaching statistics", recordLabel(a.records), recordLabel(b.records))}
      </tbody></table>
    </CompareFrame>
  );
}

async function StadiumCompare({ left, right }: { left: string; right: string }) {
  const [a, b] = await Promise.all([loadStadium(left), loadStadium(right)]);
  if (!a || !b || a.id === b.id) notFound();
  return (
    <CompareFrame title={`${a.name} and ${b.name}`} kind="stadium" leftName={a.name} rightName={b.name} leftHref={`/stadiums/${a.slug}`} rightHref={`/stadiums/${b.slug}`} leftAsset={a.asset} rightAsset={b.asset} imageKind="stadium">
      <p className="text-xs text-faint">Hosted matches count only rows linked to the stadium. A club profile venue is not a hosted match.</p>
      <MetricBars rows={[{ label: "Capacity", left: a.capacity, right: b.capacity }]} />
      <table className="w-full text-sm"><tbody>
        {cell("Country", shown(a.country), shown(b.country))}
        {cell("City", shown(a.city), shown(b.city))}
        {cell("Capacity", a.capacity == null ? "Not stored" : a.capacity.toLocaleString("en-GB"), b.capacity == null ? "Not stored" : b.capacity.toLocaleString("en-GB"))}
        {cell("Opened", shown(a.opened), shown(b.opened))}
        {cell("Recorded profile venues", String(a.profiles.length), String(b.profiles.length))}
        {cell("Linked hosted matches", String(a.hostedCount), String(b.hostedCount))}
      </tbody></table>
    </CompareFrame>
  );
}

async function TeamCompare({ kind, left, right, query }: { kind: "club" | "national"; left: string; right: string; query: Record<string, string | undefined> }) {
  const named = await loadNamedTeams(kind, left, right);
  if (!named) notFound();
  const [records, head, options] = await Promise.all([
    loadTeamComparison(named.left.id, named.right.id, query),
    loadHeadToHead(pairSlug(left, right)),
    loadStatisticsOptions(),
  ]);
  const href = kind === "national" ? "/national-teams" : "/clubs";
  return (
    <CompareFrame title={`${named.left.name} and ${named.right.name}`} kind={kind} leftName={named.left.name} rightName={named.right.name} leftHref={`${href}/${named.left.slug}`} rightHref={`${href}/${named.right.slug}`} leftAsset={null} rightAsset={null} imageKind={kind === "national" ? "national_team" : "club"}>
      <p className="text-xs text-faint">Regulation scores only. Missing scores are excluded. Shootout goals are not added. Coverage is the stored sample, not a complete all-time record.{records.capped ? " The latest 2,000 stored matches are included." : ""}</p>
      <form className="flex flex-wrap gap-2" method="get">
        <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="competition" defaultValue={query.competition ?? ""} aria-label="Competition"><option value="">All competitions</option>{options.competitions.map((item) => <option key={item.slug} value={item.slug}>{item.name}</option>)}</select>
        <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="season" defaultValue={query.season ?? ""} aria-label="Season"><option value="">All seasons</option>{options.seasons.map((item) => <option key={item.label} value={item.label}>{item.label}</option>)}</select>
        <input className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" type="date" name="from" defaultValue={query.from ?? ""} aria-label="From date" />
        <input className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" type="date" name="to" defaultValue={query.to ?? ""} aria-label="To date" />
        <button className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background" type="submit">Filter</button>
      </form>
      <MetricBars rows={[
        { label: "Wins", left: records.left.wins, right: records.right.wins },
        { label: "Goals scored", left: records.left.goalsFor, right: records.right.goalsFor },
        { label: "Clean sheets", left: records.left.clean, right: records.right.clean },
      ]} />
      <table className="w-full text-sm"><tbody>
        {cell("Eligible matches", String(records.left.eligible), String(records.right.eligible))}
        {cell("Excluded missing scores", String(records.left.excluded), String(records.right.excluded))}
        {cell("Wins", String(records.left.wins), String(records.right.wins))}
        {cell("Draws", String(records.left.draws), String(records.right.draws))}
        {cell("Losses", String(records.left.losses), String(records.right.losses))}
        {cell("Goals scored", String(records.left.goalsFor), String(records.right.goalsFor))}
        {cell("Goals conceded", String(records.left.goalsAgainst), String(records.right.goalsAgainst))}
        {cell("Goals per match", number(records.left.perMatch, 2), number(records.right.perMatch, 2))}
        {cell("Conceded per match", number(records.left.concededPerMatch, 2), number(records.right.concededPerMatch, 2))}
        {cell("Clean sheets", String(records.left.clean), String(records.right.clean))}
        {cell("Win percentage", records.left.winRate == null ? "Not stored" : `${(records.left.winRate * 100).toFixed(1)}%`, records.right.winRate == null ? "Not stored" : `${(records.right.winRate * 100).toFixed(1)}%`)}
        {cell("Home wins", `${records.left.homeWins} from ${records.left.homePlayed}`, `${records.right.homeWins} from ${records.right.homePlayed}`)}
        {cell("Away wins", `${records.left.awayWins} from ${records.left.awayPlayed}`, `${records.right.awayWins} from ${records.right.awayPlayed}`)}
        {cell("Recent form", records.left.form.join(" ") || "Not stored", records.right.form.join(" ") || "Not stored")}
        {cell("Coverage", [records.left.earliest, records.left.latest].filter(Boolean).join(" – ") || "Not stored", [records.right.earliest, records.right.latest].filter(Boolean).join(" – ") || "Not stored")}
      </tbody></table>
      <p className="text-sm">{head ? <Link className="text-primary" href={`/rivalries/${pairSlug(left, right)}`}>Head-to-head meetings</Link> : "No head-to-head route is available."}</p>
    </CompareFrame>
  );
}

function careerLabel(rows: Array<{ team: string }>) {
  if (rows.length === 0) return "Not stored";
  const names = [...new Set(rows.map((row) => row.team))].slice(0, 6);
  return `${names.join(", ")}. Observed records, not a confirmed career.`;
}

function MetricBars({ rows }: { rows: Array<{ label: string; left: number | null; right: number | null }> }) {
  const comparable = rows.filter((row): row is { label: string; left: number; right: number } => row.left != null && row.right != null);
  if (comparable.length === 0) return null;
  return (
    <div className="space-y-3" aria-hidden="true">
      {comparable.map((row) => {
        const max = Math.max(row.left, row.right, 1);
        return (
          <div key={row.label}>
            <p className="text-xs text-faint">{row.label}</p>
            <div className="mt-1 grid grid-cols-2 gap-2">
              <div className="h-1.5 rounded bg-background"><div className="h-1.5 rounded bg-primary" style={{ width: `${(row.left / max) * 100}%` }} /></div>
              <div className="h-1.5 rounded bg-background"><div className="h-1.5 rounded bg-gold" style={{ width: `${(row.right / max) * 100}%` }} /></div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function CompareFrame({ title, kind, leftName, rightName, leftHref, rightHref, leftAsset, rightAsset, imageKind, children }: { title: string; kind: string; leftName: string; rightName: string; leftHref: string; rightHref: string; leftAsset: MediaAssetDto | null; rightAsset: MediaAssetDto | null; imageKind: "player" | "coach" | "club" | "national_team" | "stadium"; children: ReactNode }) {
  return (
    <article className="space-y-5">
      <header className="rounded-3xl border border-border bg-card p-5">
        <p className="text-xs tracking-[0.14em] text-gold uppercase">{kind}</p>
        <h1 className="mt-2 grid gap-3 sm:grid-cols-2">
          <Link className="flex min-w-0 items-center gap-2 hover:text-primary" href={leftHref}><EntityImage asset={leftAsset} kind={imageKind} name={leftName} size={40} fit={imageKind === "player" || imageKind === "coach" ? "cover" : "contain"} /><span className="truncate font-display text-2xl">{leftName}</span></Link>
          <Link className="flex min-w-0 items-center gap-2 hover:text-primary sm:justify-end" href={rightHref}><span className="truncate font-display text-2xl sm:order-2">{rightName}</span><EntityImage asset={rightAsset} kind={imageKind} name={rightName} size={40} fit={imageKind === "player" || imageKind === "coach" ? "cover" : "contain"} /></Link>
        </h1>
        <p className="sr-only">{title}</p>
      </header>
      {children}
    </article>
  );
}
