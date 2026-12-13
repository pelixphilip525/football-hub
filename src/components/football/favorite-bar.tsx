import Link from "next/link";
import { dreamViewer } from "@/lib/football/dream-xi-session";
import { addFavoriteAction, removeFavoriteAction } from "@/lib/football/favorite-actions";
import { favoriteKindReady, isFavorite, type FavoriteKind } from "@/lib/football/favorites-centre";

export async function FavoriteBar({ kind, entityId, returnPath }: { kind: FavoriteKind; entityId?: string; returnPath: string }) {
  if (!entityId) return <p className="text-xs text-faint">Saving a {kind} is not available.</p>;
  if ((kind === "coach" || kind === "stadium") && !await favoriteKindReady(kind).catch(() => false)) {
    return <p className="text-xs text-faint">Saving a {kind} is not available.</p>;
  }
  const viewer = await dreamViewer();
  if (!viewer) return <p className="text-xs text-faint"><Link className="text-primary" href="/auth/sign-in">Sign in</Link> to save this favorite.</p>;
  const saved = await isFavorite(viewer.id, kind, entityId).catch(() => null);
  return (
    <form action={saved ? removeFavoriteAction : addFavoriteAction}>
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="entityId" value={entityId} />
      {saved ? <input type="hidden" name="favoriteId" value={saved} /> : null}
      <input type="hidden" name="return" value={returnPath} />
      <button className="rounded-full border border-border px-3 py-1 text-xs" type="submit" aria-pressed={Boolean(saved)}>{saved ? "Remove favorite" : "Save favorite"}</button>
    </form>
  );
}
