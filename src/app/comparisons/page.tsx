import { connection } from "next/server";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ErrorState } from "@/components/ui/states";
import { comparisonKind } from "@/lib/football/comparison";
import { choiceHref, loadComparisonChoices } from "@/lib/football/comparison-centre";
import { isCompetitionSlug } from "@/lib/football/competition-centre";
import { pairSlug } from "@/lib/football/head-to-head";

export const instant = false;

export default async function ComparisonsPage({ searchParams }: { searchParams: Promise<{ kind?: string; q?: string; a?: string; b?: string; same?: string }> }) {
  await connection();
  const params = await searchParams;
  const kind = comparisonKind(params.kind ?? "player") ?? "player";
  const selected = params.a && isCompetitionSlug(params.a) ? params.a : null;
  if (selected && params.b && params.b !== selected && isCompetitionSlug(params.b)) redirect(`/comparisons/${kind}/${pairSlug(selected, params.b)}`);
  const choices = await loadComparisonChoices(kind, params.q ?? null).catch(() => null);
  if (!choices) return <ErrorState title="Comparisons unavailable" detail="Stored entities could not be loaded." />;
  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs font-medium tracking-[0.16em] text-primary uppercase">Comparisons</p>
        <h1 className="font-display text-4xl tracking-tight">Comparisons</h1>
        <p className="mt-1 text-sm text-muted">Choose two different stored entities. Missing values stay blank, and no overall winner is declared.</p>
      </header>
      <nav className="flex flex-wrap gap-2 text-sm" aria-label="Comparison type">
        {(["player", "club", "national", "coach", "stadium"] as const).map((item) => <Link key={item} className={`rounded-full border px-3 py-1 capitalize ${kind === item ? "border-primary bg-primary text-background" : "border-border"}`} href={`/comparisons?kind=${item}`}>{item === "national" ? "National team" : item}</Link>)}
      </nav>
      <form className="flex gap-2" method="get">
        <input type="hidden" name="kind" value={kind} />
        {selected ? <input type="hidden" name="a" value={selected} /> : null}
        <input className="min-w-48 flex-1 rounded-lg border border-border bg-card px-3 py-1.5 text-sm" name="q" defaultValue={params.q ?? ""} aria-label="Search entities" placeholder="Search stored names" />
        <button className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background" type="submit">Search</button>
      </form>
      {params.same === "1" || (params.b && params.b === selected) ? <p className="text-sm text-muted">Choose two different entities.</p> : null}
      {selected ? <p className="text-sm">First selection is stored. Choose a different second entity.</p> : <p className="text-sm text-muted">Select the first entity.</p>}
      {choices.length === 0 ? <p className="text-sm text-muted">No stored match for that search.</p> : (
        <ul className="space-y-2">{choices.map((item) => {
          const href = choiceHref(kind, selected, item.slug) ?? `/comparisons/${kind}/${pairSlug(selected!, item.slug)}`;
          return <li key={item.slug}><Link className="text-sm hover:text-primary" href={href}>{item.name}</Link></li>;
        })}</ul>
      )}
    </div>
  );
}
