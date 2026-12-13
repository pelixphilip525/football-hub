import { connection } from "next/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EntityImage } from "@/components/football/entity-image";
import { FavoriteBar } from "@/components/football/favorite-bar";
import { loadTeamLinks } from "@/lib/football/team-centre";
import { MatchCardView } from "@/components/football/match-card";
import {
  chooseSeason,
  competitionTabs,
  loadCompetitionHeader,
  loadCompetitionHistory,
  loadSeasonBracket,
  loadSeasonMatches,
  loadSeasonOverview,
  loadSeasonStats,
  loadSeasonTables,
  loadSeasonTeams,
} from "@/lib/football/competition-centre";

export const instant = false;

const SCORING_NOTE = "3 points for a win and 1 for a draw, using regulation scores. This is a calculated table, not an official final table. Tie-breakers, qualification places, and point deductions are not applied.";

function href(slug: string, input: Record<string, string | null>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) if (value) params.set(key, value);
  const text = params.toString();
  return text ? `/competitions/${slug}?${text}` : `/competitions/${slug}`;
}

export default async function CompetitionPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ season?: string; tab?: string; round?: string; d?: string; page?: string }> }) {
  await connection();
  const { slug } = await params;
  const query = await searchParams;
  const header = await loadCompetitionHeader(slug).catch(() => null);
  if (!header) notFound();
  const choice = chooseSeason(header.seasons, query.season ?? null);
  const season = choice.selected;
  const tabs = competitionTabs({ type: header.competition.type, hasStageTable: header.hasStageTable, hasKnockout: header.hasKnockout });
  const tab = tabs.includes(query.tab ?? "") ? query.tab! : "overview";
  const page = Math.max(1, Number(query.page) || 1);
  const now = new Date();
  const base = { season: season?.label ?? null, tab: tab === "overview" ? null : tab, round: query.round ?? null, d: query.d ?? null };
  const organisation = header.competition.country ?? header.competition.confederation ?? "Organisation not stored";
  return (
    <article className="space-y-5">
      <header className="rounded-3xl border border-border bg-card p-5">
        <div className="flex items-start gap-3">
          <EntityImage asset={null} kind="competition" name={header.competition.name} size={52} fit="contain" />
          <div className="min-w-0">
            <p className="text-xs tracking-[0.14em] text-primary uppercase">{header.competition.type.replaceAll("_", " ")}{header.competition.archived ? " · Archived" : ""}</p>
            <h1 className="font-display text-3xl tracking-tight sm:text-4xl">{header.competition.name}</h1>
            <p className="mt-1 text-sm text-muted">{organisation}{header.competition.region ? ` · ${header.competition.region}` : ""}{header.competition.format ? ` · ${header.competition.format.replaceAll("_", " ")}` : ""}</p>
          </div>
        </div>
        <form className="mt-4 flex flex-wrap items-center gap-2" method="get">
          {tab !== "overview" ? <input type="hidden" name="tab" value={tab} /> : null}
          <label className="text-sm text-muted" htmlFor="season">Season</label>
          <select id="season" className="rounded-lg border border-border bg-background px-2 py-1.5 text-sm" name="season" defaultValue={season?.label ?? ""}>
            {header.seasons.map((item) => <option key={item.id} value={item.label}>{item.name || item.label}{item.isCurrent ? " · current" : ""}{item.scored === 0 ? " · no results" : ""}</option>)}
          </select>
          <button className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background" type="submit">Open season</button>
        </form>
        {choice.historical && choice.current ? <p className="mt-3 text-sm text-gold">Showing {season?.name || season?.label}, a historical season. The current season is {choice.current.name || choice.current.label}{choice.emptyCurrent ? " and has no stored results." : "."}</p> : null}
        {choice.requestedMissing ? <p className="mt-2 text-sm text-muted">That season is not stored. The latest season with results is shown instead.</p> : null}
        <div className="mt-3 flex flex-wrap items-center gap-3"><FavoriteBar kind="competition" entityId={header.competition.id} returnPath={`/competitions/${slug}`} /><p className="text-xs text-faint">No competition logo is stored. <Link className="text-primary" href={`/statistics?competition=${slug}${season ? `&season=${encodeURIComponent(season.label)}` : ""}`}>Calculated statistics</Link> · <Link className="text-primary" href="/transfers">Transfers</Link> · <Link className="text-primary" href={`/history/${slug}`}>History</Link> · <Link className="text-primary" href="/awards">Awards</Link> · <Link className="text-primary" href="/rivalries">Rivalries</Link> · <Link className="text-primary" href={`/calendar?competition=${slug}`}>Calendar</Link></p></div>
      </header>
      <nav className="flex gap-2 overflow-x-auto text-sm" aria-label="Competition sections">
        {tabs.map((item) => (
          <Link key={item} href={href(slug, { ...base, tab: item === "overview" ? null : item, page: null })} className={`shrink-0 rounded-full border px-3 py-1 capitalize ${tab === item ? "border-primary bg-primary text-background" : "border-border"}`} aria-current={tab === item ? "page" : undefined}>{item}</Link>
        ))}
      </nav>
      {!season ? <p className="text-sm text-muted">No season is stored for this competition.</p> : null}
      {season && tab === "overview" ? <Overview slug={slug} seasonId={season.id} seasonLabel={season.label} now={now} /> : null}
      {season && tab === "standings" ? <Standings seasonId={season.id} type={header.competition.type} now={now} /> : null}
      {season && (tab === "fixtures" || tab === "results") ? <Fixtures slug={slug} seasonId={season.id} mode={tab} round={query.round ?? null} day={query.d ?? null} page={page} now={now} base={base} /> : null}
      {season && tab === "teams" ? <Teams seasonId={season.id} /> : null}
      {season && tab === "statistics" ? <Stats seasonId={season.id} type={header.competition.type} now={now} /> : null}
      {season && tab === "bracket" ? <Bracket seasonId={season.id} now={now} /> : null}
      {season && tab === "history" ? <History competitionId={header.competition.id} slug={slug} /> : null}
    </article>
  );
}

async function Overview({ slug, seasonId, seasonLabel, now }: { slug: string; seasonId: string; seasonLabel: string; now: Date }) {
  const data = await loadSeasonOverview(seasonId, now);
  return (
    <section className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">Live</span>{data.live}</p>
        <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">Upcoming</span>{data.upcoming}</p>
        <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">Record updated</span>{data.updatedAt ? data.updatedAt.slice(0, 16).replace("T", " ") + " UTC" : "Not stored"}</p>
      </div>
      {data.pastScheduled > 0 ? <p className="text-xs text-faint">{data.pastScheduled} scheduled matches have a kickoff that has already passed. They are not listed as upcoming.</p> : null}
      {data.recent.length === 0 ? <p className="text-sm text-muted">No finished result is stored for this season.</p> : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{data.recent.map((match) => <MatchCardView key={match.id} match={match} scoreDetail={match.scoreDetail} round={match.round} />)}</div>
      )}
      <p className="text-sm"><Link className="text-primary" href={href(slug, { season: seasonLabel, tab: "results" })}>All results</Link></p>
    </section>
  );
}

async function Standings({ seasonId, type, now }: { seasonId: string; type: string; now: Date }) {
  const data = await loadSeasonTables(seasonId, type, now.toISOString());
  if (data.tables.length === 0) return <p className="text-sm text-muted">No standings can be calculated from the stored results.</p>;
  const links = await loadTeamLinks(data.tables.flatMap((table) => table.rows.map((row) => row.teamId).filter((id): id is string => Boolean(id))));
  return (
    <div className="space-y-4">
      <p className="text-xs text-faint">{data.source === "official" ? "Official table from Football-Data.org. Missing values stay blank. Free-plan scores are delayed, not live." : SCORING_NOTE}{data.partial ? " The preview stopped at 500 matches." : ""}</p>
      {data.tables.map((table) => (
        <section key={table.name} className="overflow-x-auto rounded-2xl border border-border bg-card p-3">
          <h2 className="font-display text-xl">{table.name}</h2>
          {"missing" in table && table.missing > 0 ? <p className="text-xs text-faint">{table.missing} matches have no regulation score and are excluded.</p> : null}
          <table className="mt-2 w-full min-w-[680px] text-left text-sm">
            <thead className="text-xs tracking-wide text-faint uppercase"><tr><th className="py-2">#</th><th>Team</th><th>P</th><th>W</th><th>D</th><th>L</th><th>GF</th><th>GA</th><th>GD</th><th>Pts</th><th>Form</th></tr></thead>
            <tbody>
              {table.rows.map((row) => (
                <tr key={row.teamId ?? row.team} className="border-t border-border">
                  <td className="py-1.5 tabular-nums text-faint">{row.position}</td>
                  <td>{row.teamId && links.get(row.teamId) ? <Link className="hover:text-primary" href={`${links.get(row.teamId)!.kind === "national" ? "/national-teams" : "/clubs"}/${links.get(row.teamId)!.slug}`}>{row.team}</Link> : row.team}</td>
                  <td className="tabular-nums">{row.played ?? "–"}</td>
                  <td className="tabular-nums">{row.won ?? "–"}</td>
                  <td className="tabular-nums">{row.drawn ?? "–"}</td>
                  <td className="tabular-nums">{row.lost ?? "–"}</td>
                  <td className="tabular-nums">{row.goalsFor ?? "–"}</td>
                  <td className="tabular-nums">{row.goalsAgainst ?? "–"}</td>
                  <td className="tabular-nums">{row.goalDifference ?? "–"}</td>
                  <td className="font-medium tabular-nums">{row.points ?? "–"}</td>
                  <td className="tracking-wide text-muted">{row.form || "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  );
}

async function Fixtures({ slug, seasonId, mode, round, day, page, now, base }: { slug: string; seasonId: string; mode: "fixtures" | "results"; round: string | null; day: string | null; page: number; now: Date; base: Record<string, string | null> }) {
  const data = await loadSeasonMatches({ seasonId, round, day, mode, page, now });
  return (
    <section className="space-y-3">
      <form className="flex flex-wrap gap-2" method="get">
        <input type="hidden" name="tab" value={mode} />
        {base.season ? <input type="hidden" name="season" value={base.season} /> : null}
        <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="round" defaultValue={round ?? ""} aria-label="Round">
          <option value="">All rounds</option>
          {data.rounds.map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}
        </select>
        <input className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" type="date" name="d" defaultValue={data.day ?? ""} aria-label="Match date" />
        <button className="rounded-lg border border-border px-3 py-1.5 text-sm" type="submit">Filter</button>
      </form>
      {data.matches.length === 0 ? <p className="text-sm text-muted">{mode === "fixtures" ? "No upcoming fixture is stored for this season." : "No finished result matches this filter."}</p> : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{data.matches.map((match) => <MatchCardView key={match.id} match={match} scoreDetail={match.scoreDetail} round={match.round} />)}</div>
      )}
      <div className="flex gap-3 text-sm">
        {page > 1 ? <Link className="text-primary" href={href(slug, { ...base, page: String(page - 1) })}>Previous page</Link> : null}
        {data.hasNext ? <Link className="text-primary" href={href(slug, { ...base, page: String(page + 1) })}>Next page</Link> : null}
      </div>
    </section>
  );
}

async function Teams({ seasonId }: { seasonId: string }) {
  const teams = await loadSeasonTeams(seasonId);
  if (teams.length === 0) return <p className="text-sm text-muted">No participants are stored for this season.</p>;
  return (
    <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
      {teams.map((team) => (
        <li key={team.id} data-team-slug={team.slug} data-team-kind={team.kind} className="flex items-center gap-3 rounded-xl border border-border bg-card px-3 py-2">
          <EntityImage asset={team.asset} kind={team.kind === "national" ? "national_team" : "club"} name={team.name} size={36} fit="contain" />
          <span className="min-w-0"><Link className="block truncate text-sm hover:text-primary" href={`${team.kind === "national" ? "/national-teams" : "/clubs"}/${team.slug}`}>{team.name}</Link>{team.group ? <span className="block text-xs text-faint">{team.group}</span> : null}</span>
        </li>
      ))}
    </ul>
  );
}

async function Stats({ seasonId, type, now }: { seasonId: string; type: string; now: Date }) {
  const data = await loadSeasonStats(seasonId, type, now.toISOString());
  return (
    <section className="space-y-3">
      <p className="text-xs text-faint">Counts use stored matches. Goals use regulation scores only. A missing score is not counted as zero.{data.derived ? " Team order is calculated, not official." : " Official table from Football-Data.org. Free-plan scores are delayed, not live."}</p>
      <dl className="grid gap-3 sm:grid-cols-3">
        <Stat label="Matches" value={String(data.matches)} />
        <Stat label="Finished" value={String(data.finished)} />
        <Stat label="With a score" value={String(data.scored)} />
        <Stat label="Goals" value={data.goals == null ? "Unavailable" : String(data.goals)} />
        <Stat label="Goals per match" value={data.goalsPerMatch == null ? "Unavailable" : String(data.goalsPerMatch)} />
        <Stat label="Draws" value={data.draws == null ? "Unavailable" : String(data.draws)} />
        <Stat label="Regulation winners" value={data.decisive == null ? "Unavailable" : String(data.decisive)} />
      </dl>
      {data.scorers === 0 ? <p className="text-sm text-muted">Top scorers are not stored.</p> : <p className="text-sm text-muted">{data.scorers} player statistic rows are stored.</p>}
      {data.leaders.length > 0 ? (
        <ol className="space-y-1 text-sm">{data.leaders.map((row) => <li key={row.teamId}>{row.position}. {row.team} · {row.points} pts</li>)}</ol>
      ) : type !== "league" ? <p className="text-sm text-muted">A single team ranking is not calculated for this competition format.</p> : null}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="rounded-2xl border border-border bg-card p-3"><dt className="text-xs text-faint">{label}</dt><dd className="font-display text-2xl">{value}</dd></div>;
}

async function Bracket({ seasonId, now }: { seasonId: string; now: Date }) {
  const data = await loadSeasonBracket(seasonId, now);
  if (data.empty) return <p className="text-sm text-muted">No knockout round is stored. Stages exist only where matches are linked, and these matches are not linked to a stage, so no bracket path is drawn.</p>;
  return (
    <div className="space-y-4">
      <p className="text-xs text-faint">{data.linked ? "Matches are linked to stored stages." : "Matches are not linked to stored stages, so this is a round-by-round list rather than a bracket path."} An aggregate is the sum of regulation goals from two stored legs. It is not a declared tie winner.</p>
      <div className="grid gap-4 lg:grid-cols-2">
        {data.rounds.map((round) => (
          <section key={round.name} className="rounded-2xl border border-border bg-card p-3">
            <h2 className="font-display text-xl">{round.name.replaceAll("_", " ")}</h2>
            <div className="mt-2 space-y-3">
              {round.ties.map((tie) => (
                <div key={tie.id} className="space-y-2">
                  {tie.matches.map((match) => <MatchCardView key={match.id} match={match} />)}
                  {tie.matches.length === 2 ? <p className="text-xs text-gold">{tie.aggregate ? `Regulation aggregate ${tie.aggregate}` : "Both scores are not stored, so no aggregate is shown."}</p> : null}
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

async function History({ competitionId, slug }: { competitionId: string; slug: string }) {
  const seasons = await loadCompetitionHistory(competitionId);
  if (seasons.length === 0) return <p className="text-sm text-muted">No historical season is stored.</p>;
  return (
    <ul className="space-y-3">
      {seasons.map((item) => (
        <li key={item.id} className="rounded-2xl border border-border bg-card p-3">
          <Link className="font-medium hover:text-primary" href={href(slug, { season: item.label, tab: null })}>{item.name || item.label}</Link>
          {item.isCurrent ? <span className="ml-2 text-xs text-primary">Current</span> : null}
          <p className="text-xs text-faint">{item.matches} matches · {item.scored} with a score</p>
          {item.final ? <p className="mt-1 text-sm">{item.final.winner ? <span className="text-gold">{item.final.winner}</span> : "Winner not established"} · {item.final.finalists.join(" and ")}{item.final.score ? ` · ${item.final.score}` : ""}{item.final.penalties ? ` · penalties ${item.final.penalties}` : ""} · {item.final.method}</p> : null}
          {item.finalNote ? <p className="text-xs text-faint">{item.finalNote}</p> : null}
          {!item.final && !item.finalNote ? <p className="text-xs text-muted">No single final is stored, so no champion is inferred.</p> : null}
        </li>
      ))}
    </ul>
  );
}
