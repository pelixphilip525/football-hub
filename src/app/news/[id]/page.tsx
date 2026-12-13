import { connection } from "next/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { readNewsArticle } from "@/lib/news/articles";

export const instant = false;

export default async function NewsArticlePage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const article = await readNewsArticle(id).catch(() => null);
  if (!article) notFound();
  return (
    <article className="space-y-3">
      <p className="text-sm"><Link className="text-primary" href="/news">News</Link></p>
      <h1 className="font-display text-4xl">{article.title}</h1>
      <p className="text-sm text-muted">{article.sourceName}{article.publishedAt ? ` · ${article.publishedAt instanceof Date ? article.publishedAt.toISOString() : String(article.publishedAt)}` : ""}{article.license ? ` · ${article.license}` : ""}</p>
      {article.canonicalUrl ? <p className="text-sm"><a className="text-primary" href={article.canonicalUrl}>Original article</a></p> : <p className="text-sm text-muted">No original address is stored.</p>}
    </article>
  );
}
