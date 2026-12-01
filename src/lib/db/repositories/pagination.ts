export type CursorPage<T> = {
  items: T[];
  nextCursor: string | null;
};

export function buildCursorPage<T extends { id: string }>(
  items: T[],
  limit: number,
  getCursor?: (item: T) => string,
): CursorPage<T> {
  const hasMore = items.length > limit;
  const page = hasMore ? items.slice(0, limit) : items;
  const last = page[page.length - 1];
  return {
    items: page,
    nextCursor: hasMore && last ? (getCursor ? getCursor(last) : last.id) : null,
  };
}

/** Hard ceiling for scoped non-paginated reads (per-match / per-user). */
export const SCOPED_LIST_HARD_LIMIT = 500;
