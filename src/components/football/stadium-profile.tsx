import type { ReactNode } from "react";
import Link from "next/link";
import { EntityImage } from "@/components/football/entity-image";
import type { loadStadium } from "@/lib/football/stadium-centre";

const TABS = ["overview", "clubs", "matches", "history", "gallery"] as const;

function tabHref(base: string, tab: string) {
  return tab === "overview" ? base : `${base}?tab=${tab}`;
}

function fact(label: string, value: string | null) {
  return <p className="rounded-2xl border border-border bg-card p-3 text-sm"><span className="block text-xs text-faint">{label}</span>{value ?? "Not stored"}</p>;
}

export function StadiumProfile({ stadium, tab, favorite }: { stadium: NonNullable<Awaited<ReturnType<typeof loadStadium>>>; tab: string; favorite?: ReactNode }) {
  const current = TABS.includes(tab as never) ? tab : "overview";
  const base = `/stadiums/${stadium.slug}`;
  const coordinates = stadium.latitude != null && stadium.longitude != null ? `${stadium.latitude}, ${stadium.longitude}` : null;
  return (
    <article className="space-y-5">
      <header className="rounded-3xl border border-border bg-card p-5">
        <div className="flex items-start gap-3">
          <EntityImage asset={stadium.asset} kind="stadium" name={stadium.name} size={72} fit="cover" />
          <div className="min-w-0">
            <p className="text-xs tracking-[0.14em] text-primary uppercase">Stadium</p>
            <h1 className="font-display text-3xl tracking-tight sm:text-4xl">{stadium.name}</h1>
            <p className="mt-1 text-sm text-muted">{[stadium.city, stadium.country].filter(Boolean).join(" · ") || "Location not stored"}</p>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">{favorite}<p className="text-xs text-faint">{stadium.asset ? `Photograph: ${stadium.asset.attribution ?? stadium.asset.license}` : "No verified photograph is stored."} <Link className="text-primary" href={`/comparisons?kind=stadium&a=${stadium.slug}`}>Compare</Link></p></div>
      </header>
      <nav className="flex gap-2 overflow-x-auto text-sm" aria-label="Stadium sections">
        {TABS.map((item) => <Link key={item} href={tabHref(base, item)} className={`shrink-0 rounded-full border px-3 py-1 capitalize ${current === item ? "border-primary bg-primary text-background" : "border-border"}`} aria-current={current === item ? "page" : undefined}>{item}</Link>)}
      </nav>
      {current === "overview" ? (
        <section className="grid gap-3 sm:grid-cols-2">
          {fact("Name", stadium.name)}
          {fact("Country", stadium.country)}
          {fact("City", stadium.city)}
          {fact("Address", null)}
          {fact("Capacity", stadium.capacity != null ? stadium.capacity.toLocaleString("en-GB") : null)}
          {fact("Opened", stadium.opened)}
          {fact("Surface", null)}
          {fact("Coordinates", coordinates)}
          {coordinates ? <p className="text-sm text-muted sm:col-span-2">Coordinates are stored. No map service is connected.</p> : <p className="text-sm text-muted sm:col-span-2">Coordinates are not stored, so no map is shown.</p>}
        </section>
      ) : null}
      {current === "clubs" ? <Associations stadium={stadium} /> : null}
      {current === "matches" ? <Matches stadium={stadium} /> : null}
      {current === "history" ? <History stadium={stadium} /> : null}
      {current === "gallery" ? <p className="text-sm text-muted">{stadium.asset ? `The verified photograph is shown in the header. ${stadium.asset.attribution ?? stadium.asset.license}` : "No verified stadium photograph is stored."}</p> : null}
    </article>
  );
}

function Associations({ stadium }: { stadium: NonNullable<Awaited<ReturnType<typeof loadStadium>>> }) {
  if (stadium.profiles.length === 0 && stadium.associations.length === 0) return <p className="text-sm text-muted">No club or national-team association is stored.</p>;
  return (
    <div className="space-y-3">
      <p className="text-xs text-faint">A club profile venue is a recorded link. It is not a confirmed current home, and it does not mean this stadium hosted the club&apos;s matches.</p>
      <ul className="space-y-2">
        {stadium.profiles.map((team) => <li key={team.slug} className="rounded-2xl border border-border bg-card p-3 text-sm"><Link className="font-medium hover:text-primary" href={team.kind === "national" ? `/national-teams/${team.slug}` : `/clubs/${team.slug}`}>{team.name}</Link><span className="block text-xs text-faint">Recorded club profile venue. Not a confirmed current home.</span></li>)}
        {stadium.associations.map((team) => <li key={`${team.slug}-${team.from}`} className="rounded-2xl border border-border bg-card p-3 text-sm"><Link className="font-medium hover:text-primary" href={team.kind === "national" ? `/national-teams/${team.slug}` : `/clubs/${team.slug}`}>{team.name}</Link><span className="block text-xs text-muted">{team.from ?? "Start not stored"}{team.to ? ` – ${team.to}` : " – open"}</span><span className="block text-xs text-faint">{team.to ? "Historical association" : "Open association. Not a confirmed current home."}</span></li>)}
      </ul>
    </div>
  );
}

function Matches({ stadium }: { stadium: NonNullable<Awaited<ReturnType<typeof loadStadium>>> }) {
  if (stadium.hostedCount === 0) return <p className="text-sm text-muted">No match is linked to this stadium. Club home matches are not assumed to have been played here.</p>;
  return (
    <div className="space-y-2">
      <p className="text-xs text-faint">{stadium.hostedCount} stored matches use this stadium record.</p>
      <ul className="space-y-2 text-sm">{stadium.hosted.map((match) => <li key={match.id}><Link className="hover:text-primary" href={`/matches/${match.id}`}>{match.home} {match.home_ft ?? "–"}–{match.away_ft ?? "–"} {match.away}</Link><span className="block text-xs text-faint">{match.status}{match.kickoff_at ? ` · ${match.kickoff_at.slice(0, 10)}` : ""}</span></li>)}</ul>
    </div>
  );
}

function History({ stadium }: { stadium: NonNullable<Awaited<ReturnType<typeof loadStadium>>> }) {
  if (stadium.names.length === 0 && !stadium.opened) return <p className="text-sm text-muted">No former name, opening date, or other historical record is stored.</p>;
  return (
    <ul className="space-y-2 text-sm">
      {stadium.opened ? <li className="rounded-2xl border border-border bg-card p-3">Opened {stadium.opened}</li> : null}
      {stadium.names.map((name) => <li key={`${name.name}-${name.valid_from}`} className="rounded-2xl border border-border bg-card p-3">{name.name}<span className="block text-xs text-faint">{name.valid_from ?? "Start not stored"}{name.valid_to ? ` – ${name.valid_to}` : ""}</span></li>)}
    </ul>
  );
}

export function StadiumCard({ href, name, detail }: { href: string; name: string; detail: string }) {
  return (
    <Link href={href} className="flex items-center gap-3 rounded-2xl border border-border bg-card px-3 py-3 hover:border-primary">
      <EntityImage asset={null} kind="stadium" name={name} size={48} fit="cover" />
      <span className="min-w-0"><span className="block truncate font-medium">{name}</span><span className="block truncate text-xs text-faint">{detail}</span></span>
    </Link>
  );
}
