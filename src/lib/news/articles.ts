import { desc, eq, ilike, or } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { newsArticles } from "@/lib/db/schema/history";

function pattern(value: string) {
  return `%${value.slice(0, 80).replace(/[%_]/g, "")}%`;
}

export async function listNewsArticles(query: string) {
  const db = getDb();
  const q = query.trim().slice(0, 80);
  const where = q.length >= 2 ? or(ilike(newsArticles.title, pattern(q)), ilike(newsArticles.sourceName, pattern(q))) : undefined;
  return db.select({
    id: newsArticles.id,
    title: newsArticles.title,
    sourceName: newsArticles.sourceName,
    canonicalUrl: newsArticles.canonicalUrl,
    publishedAt: newsArticles.publishedAt,
  }).from(newsArticles).where(where).orderBy(desc(newsArticles.createdAt)).limit(24);
}

export async function readNewsArticle(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const rows = await getDb().select().from(newsArticles).where(eq(newsArticles.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function searchNewsArticles(query: string, limit: number, offset: number) {
  const term = pattern(query);
  const rows = await getDb().select({
    id: newsArticles.id,
    title: newsArticles.title,
  }).from(newsArticles).where(or(ilike(newsArticles.title, term), ilike(newsArticles.sourceName, term))).orderBy(desc(newsArticles.createdAt)).limit(limit).offset(offset);
  return rows.map((row) => ({ id: row.id, label: row.title, href: `/news/${row.id}` }));
}
