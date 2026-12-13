import { connection } from "next/server";
import Link from "next/link";
import { NEWS_SOURCES } from "@/lib/news/collection";
import { listNewsArticles } from "@/lib/news/articles";

export const instant = false;

export default async function NewsPage({ searchParams }: { searchParams: Promise<{ q?: string; source?: string }> }) {
  await connection();
  const params = await searchParams;
  const enabled = NEWS_SOURCES.filter((source) => source.enabled);
  const query = params.q?.trim() ?? "";
  const articles = await listNewsArticles(query).catch(() => null);
  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs font-medium tracking-[0.16em] text-gold uppercase">News</p>
        <h1 className="font-display text-4xl tracking-tight">News</h1>
        <p className="mt-1 text-sm text-muted">{enabled.length} enabled sources. {articles ? `${articles.length} stored articles shown` : "Article storage is unavailable"}. Readers are sent to the original publisher.</p>
      </header>
      <form className="flex flex-wrap gap-2" method="get">
        <input className="min-w-48 flex-1 rounded-lg border border-border bg-card px-3 py-1.5 text-sm" name="q" defaultValue={query} aria-label="Search news" placeholder="Search headlines" />
        <button className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-background" type="submit">Search</button>
      </form>
      {articles == null ? <p className="text-sm text-danger">Articles could not be loaded.</p> : articles.length === 0 ? (
        <p className="text-sm text-muted">No article is stored. Article storage is available. News sources stay disabled until republication permission is verified. A public website is not permission to copy its reporting.</p>
      ) : (
        <ul className="space-y-3">
          {articles.map((article) => (
            <li key={article.id} className="rounded-2xl border border-border bg-card p-4">
              <Link className="font-display text-2xl" href={`/news/${article.id}`}>{article.title}</Link>
              <p className="mt-1 text-sm text-muted">{article.sourceName}{article.publishedAt ? ` · ${article.publishedAt instanceof Date ? article.publishedAt.toISOString() : String(article.publishedAt)}` : ""}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
