import Link from "next/link";
import { FavoriteBar } from "@/components/football/favorite-bar";
import { EntityImage } from "@/components/football/entity-image";
import { MatchCardView } from "@/components/football/match-card";
import { loadAppointments, loadSquad, loadTeamHistory, loadTeamMatchFilters, loadTeamMatches, loadTeamStats, type loadTeamProfile } from "@/lib/football/team-centre";
import { loadClubHonours } from "@/lib/football/heritage-centre";
import { loadClubTransfers } from "@/lib/football/transfer-centre";

const CLUB_TABS = ["overview", "squad", "matches", "standings", "statistics", "transfers", "history", "trophies", "gallery"] as const;
const NATIONAL_TABS = ["overview", "squad", "matches", "tournaments", "statistics", "history", "gallery"] as const;

function href(base: string, tab: string | null) {
  return tab ? `${base}?tab=${tab}` : base;
}

export async function TeamProfile({ team, tab, now, query }: { team: NonNullable<Awaited<ReturnType<typeof loadTeamProfile>>>; tab: string; now: Date; query: { competition?: string; season?: string; side?: string; page?: string } }) {
  const kind = team.kind === "national" ? "national" : "club";
  const tabs = kind === "national" ? NATIONAL_TABS : CLUB_TABS;
  const current = tabs.includes(tab as never) ? tab : "overview";
  const base = kind === "national" ? `/national-teams/${team.slug}` : `/clubs/${team.slug}`;
  const imageKind = kind === "national" ? "national_team" : "club";
  return (
    <article className="space-y-5">
      <header className="rounded-3xl border border-border bg-card p-5">
        <div className="flex items-start gap-3">
          <EntityImage asset={team.asset} kind={imageKind} name={team.name} size={56} fit="contain" />
          <div>
            <p className="text-xs tracking-[0.14em] text-primary uppercase">{kind === "national" ? "National team" : "Club"}</p>
            <h1 className="font-display text-3xl tracking-tight sm:text-4xl">{team.name}</h1>
            <p className="mt-1 text-sm text-muted">{[team.country, team.city, team.confederation].filter(Boolean).join(" · ") || "Country not stored"}</p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3"><FavoriteBar kind="team" entityId={team.id} returnPath={base} /><p className="text-xs text-faint">{team.asset ? "Image licence is on the picture." : "No verified image is stored."}</p></div>
      </header>
      <nav className="flex gap-2 overflow-x-auto text-sm" aria-label="Team sections">
        {tabs.map((item) => <Link key={item} href={href(base, item === "overview" ? null : item)} className={`shrink-0 rounded-full border px-3 py-1 capitalize ${current === item ? "border-primary bg-primary text-background" : "border-border"}`} aria-current={current === item ? "page" : undefined}>{item}</Link>)}
      </nav>
      {current === "overview" ? <Overview team={team} /> : null}
      {current === "squad" ? <Squad teamId={team.id} now={now} /> : null}
      {current === "matches" ? <Matches teamId={team.id} now={now} base={base} query={query} /> : null}
      {current === "standings" || current === "tournaments" ? <Participation teamId={team.id} /> : null}
      {current === "statistics" ? <Stats teamId={team.id} /> : null}
      {current === "transfers" ? <Transfers teamId={team.id} /> : null}
      {current === "history" ? <Participation teamId={team.id} /> : null}
      {current === "trophies" ? <Trophies teamId={team.id} /> : null}
      {current === "gallery" ? <p className="text-sm text-muted">{team.asset ? "The verified image is shown in the header. No further photograph is stored." : "No photograph is stored."}</p> : null}
    </article>
  );
}

function Overview({ team }: { team: NonNullable<Awaited<ReturnType<typeof loadTeamProfile>>> }) {
  return (
    <section className="grid gap-3 sm:grid-cols-2">
      <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">Country</span>{team.country ?? "Not stored"}</p>
      {team.kind === "club" ? <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">City</span>{team.city ?? "Not stored"}</p> : null}
      <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">Founded</span>{team.founded?.slice(0, 4) ?? "Not stored"}</p>
      <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">Stadium</span>{team.stadiumSlug ? <Link className="hover:text-primary" href={`/stadiums/${team.stadiumSlug}`}>{team.stadium}</Link> : (team.stadium ?? "Not stored")}{team.capacity ? ` · ${team.capacity.toLocaleString("en-GB")}` : ""}</p>
      <p className="rounded-2xl border border-border bg-card p-3 text-sm sm:col-span-2"><Link className="text-primary" href={`/statistics?${team.kind === "national" ? "team" : "club"}=${team.slug}`}>Calculated statistics</Link> · <Link className="text-primary" href={`/rivalries?kind=${team.kind === "national" ? "national" : "club"}&a=${team.slug}`}>Head-to-head</Link> · <Link className="text-primary" href={`/comparisons?kind=${team.kind === "national" ? "national" : "club"}&a=${team.slug}`}>Compare</Link><span className="block text-xs text-faint">Regulation scores only. A stored meeting is not a rivalry name.</span></p>
      {team.kind === "club" ? <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">Website</span>{team.website && /^https?:\/\//.test(team.website) ? <a className="text-primary" href={team.website}>{team.website.replace(/^https?:\/\//, "")}</a> : "Not stored"}</p> : null}
      {team.kind === "club" ? <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">Colours</span>Not stored</p> : null}
      {team.kind === "national" ? <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">Association</span>{team.association ?? "Not stored"}{team.fifa ? ` · ${team.fifa}` : ""}</p> : null}
      <Coach teamId={team.id} />
    </section>
  );
}

async function Coach({ teamId }: { teamId: string }) {
  const data = await loadAppointments(teamId);
  if (data.rows.length === 0) return <p className="rounded-2xl border border-border bg-card p-3 text-sm sm:col-span-2">No coach appointment is stored.</p>;
  return (
    <div className="rounded-2xl border border-border bg-card p-3 text-sm sm:col-span-2">
      <p className="text-xs text-faint">Coaches</p>
      {data.state === "overlapping" ? <p className="mt-1 text-gold">More than one appointment is open, so the current manager is not established.</p> : null}
      {data.state === "open" ? <p className="mt-1">One appointment is open. It is not marked as a confirmed current manager.</p> : null}
      <ul className="mt-2 space-y-1">{data.rows.map((row) => <li key={`${row.slug}-${row.start}`}><Link data-coach-slug={row.slug} className="hover:text-primary" href={`/coaches/${row.slug}`}>{row.name}</Link> · {row.role.replaceAll("_", " ")} · {row.start}{row.end ? ` – ${row.end}` : " – open"}</li>)}</ul>
    </div>
  );
}

async function Squad({ teamId, now }: { teamId: string; now: Date }) {
  const squad = await loadSquad(teamId, now);
  if (squad.length === 0) return <p className="text-sm text-muted">No squad membership is stored.</p>;
  const groups = ["Goalkeepers", "Defenders", "Midfielders", "Forwards", "Unknown positions"] as const;
  return (
    <div className="space-y-4">
      <p className="text-xs text-faint">These memberships have no end date and were recorded on {squad[0]?.start ?? "an unknown date"}. They are observed records, not a confirmed current squad.</p>
      {groups.map((group) => {
        const rows = squad.filter((player) => player.group === group);
        if (rows.length === 0) return null;
        return (
          <section key={group}>
            <h2 className="mb-2 font-display text-xl">{group}</h2>
            <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {rows.map((player) => (
                <li key={player.id}>
                  <Link href={`/players/${player.slug}`} data-player-slug={player.slug} className="flex items-center gap-3 rounded-xl border border-border bg-card px-3 py-2 hover:border-primary">
                  <EntityImage asset={player.asset} kind="player" name={player.name} size={40} fit="cover" />
                  <span className="min-w-0 text-sm"><span className="block truncate">{player.name}</span><span className="block truncate text-xs text-faint">{[player.position, player.nationality, player.number != null ? `#${player.number}` : null, player.age != null ? `${player.age}` : null].filter(Boolean).join(" · ") || "Details not stored"}</span>                  </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

async function Matches({ teamId, now, base, query }: { teamId: string; now: Date; base: string; query: { competition?: string; season?: string; side?: string; page?: string } }) {
  const page = Math.max(1, Number(query.page) || 1);
  const filters = { competitionId: query.competition ?? null, season: query.season ?? null, side: query.side ?? null };
  const [results, fixtures, options] = await Promise.all([
    loadTeamMatches({ teamId, mode: "results", page, now, ...filters }),
    loadTeamMatches({ teamId, mode: "fixtures", page: 1, now, ...filters }),
    loadTeamMatchFilters(teamId),
  ]);
  const next = new URLSearchParams({ tab: "matches" });
  if (query.competition) next.set("competition", query.competition);
  if (query.season) next.set("season", query.season);
  if (query.side) next.set("side", query.side);
  return (
    <div className="space-y-4">
      <form className="flex flex-wrap gap-2" method="get">
        <input type="hidden" name="tab" value="matches" />
        {options.competitions.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="competition" defaultValue={query.competition ?? ""} aria-label="Competition"><option value="">All competitions</option>{options.competitions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select> : null}
        {options.seasons.length > 0 ? <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="season" defaultValue={query.season ?? ""} aria-label="Season"><option value="">All seasons</option>{options.seasons.map((item) => <option key={item} value={item}>{item}</option>)}</select> : null}
        <select className="rounded-lg border border-border bg-card px-2 py-1.5 text-sm" name="side" defaultValue={query.side ?? ""} aria-label="Home or away"><option value="">Home and away</option><option value="home">Home</option><option value="away">Away</option></select>
        <button className="rounded-lg border border-border px-3 py-1.5 text-sm" type="submit">Filter</button>
      </form>
      <section>
        <h2 className="mb-2 font-display text-xl">Upcoming</h2>
        {fixtures.matches.length === 0 ? <p className="text-sm text-muted">No upcoming fixture is stored. A past scheduled match is not listed here.</p> : <div className="grid gap-3 md:grid-cols-2">{fixtures.matches.map((match) => <MatchCardView key={match.id} match={match} scoreDetail={match.scoreDetail} />)}</div>}
      </section>
      <section>
        <h2 className="mb-2 font-display text-xl">Results</h2>
        {results.matches.length === 0 ? <p className="text-sm text-muted">No finished result matches this filter.</p> : <div className="grid gap-3 md:grid-cols-2">{results.matches.map((match) => <MatchCardView key={match.id} match={match} scoreDetail={match.scoreDetail} />)}</div>}
        <p className="mt-2 text-xs text-faint">Open a result for the stored head-to-head.</p>
        <div className="mt-2 flex gap-3 text-sm">
          {page > 1 ? <Link className="text-primary" href={`${base}?${next.toString()}&page=${page - 1}`}>Previous</Link> : null}
          {results.hasNext ? <Link className="text-primary" href={`${base}?${next.toString()}&page=${page + 1}`}>Next</Link> : null}
        </div>
      </section>
    </div>
  );
}

async function Participation({ teamId }: { teamId: string }) {
  const rows = await loadTeamHistory(teamId);
  if (rows.length === 0) return <p className="text-sm text-muted">No competition-season participation is stored. Historical matches are not treated as current membership. <Link className="text-primary" href="/history">History</Link></p>;
  return (
    <ul className="space-y-2 text-sm">
      {rows.map((row) => (
        <li key={`${row.slug}-${row.season}`} className="rounded-xl border border-border bg-card px-3 py-2">
          <Link className="hover:text-primary" href={`/competitions/${row.slug}?season=${encodeURIComponent(row.season)}&tab=standings`}>{row.name || row.competition} · {row.season}</Link>
          {row.current ? <span className="ml-2 text-xs text-gold">Current season record. Not inferred from older seasons.</span> : <span className="ml-2 text-xs text-faint">Historical participation</span>}
        </li>
      ))}
    </ul>
  );
}

async function Trophies({ teamId }: { teamId: string }) {
  const honours = await loadClubHonours(teamId);
  if (honours.achievements.length + honours.champions.length === 0) return <p className="text-sm text-muted">No verified trophy is stored. <Link className="text-primary" href="/awards">Awards</Link></p>;
  return (
    <ul className="space-y-2 text-sm">
      {honours.champions.map((row) => <li key={row.id}><Link className="hover:text-primary" href={`/history/${row.slug}`}>{row.competition} · {row.season}</Link></li>)}
      {honours.achievements.map((row) => <li key={row.id}>{row.trophy ? <Link className="hover:text-primary" href={`/awards/${row.trophy}`}>{row.title}</Link> : row.title}<span className="block text-xs text-faint">{row.date ?? "Date not stored"}</span></li>)}
    </ul>
  );
}

async function Stats({ teamId }: { teamId: string }) {
  const stats = await loadTeamStats(teamId);
  if (!stats.played) return <p className="text-sm text-muted">No finished match with both scores is stored, so statistics are unavailable.</p>;
  return (
    <section>
      <p className="text-xs text-faint">Calculated from stored regulation scores. Missing scores are excluded. This is not an official team record. Recent form: {stats.form || "Unavailable"}.</p>
      <dl className="mt-3 grid gap-3 sm:grid-cols-3">
        {[["Played", stats.played], ["Wins", stats.wins], ["Draws", stats.draws], ["Losses", stats.losses], ["Goals for", stats.goalsFor], ["Goals against", stats.goalsAgainst]].map(([label, value]) => (
          <div key={String(label)} className="rounded-2xl border border-border bg-card p-3"><dt className="text-xs text-faint">{label}</dt><dd className="font-display text-2xl">{value ?? "Unavailable"}</dd></div>
        ))}
      </dl>
    </section>
  );
}

async function Transfers({ teamId }: { teamId: string }) {
  const rows = await loadClubTransfers(teamId);
  if (rows.length === 0) return <p className="text-sm text-muted">No transfer is stored. A squad observation is not a transfer.</p>;
  return <ul className="space-y-2 text-sm">{rows.map((row) => <li key={row.id}><Link className="hover:text-primary" href={`/transfers/${row.id}`}>{row.direction} · {row.player}</Link><span className="block text-xs text-faint">{row.date ?? "Date not stored"} · {row.fee.label}</span></li>)}</ul>;
}
