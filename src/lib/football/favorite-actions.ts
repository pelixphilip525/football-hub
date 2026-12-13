"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getAuthSession } from "@/lib/auth/session";
import { ensureUserProfile } from "@/lib/auth/profiles";
import { deleteOwnedFavorite, insertOwnedFavorite, withFavoriteSql, type FavoriteKind } from "@/lib/football/favorites-centre";

function kindOf(value: FormDataEntryValue | null): FavoriteKind | null {
  return value === "team" || value === "player" || value === "competition" || value === "match" || value === "coach" || value === "stadium" ? value : null;
}

function returnPath(value: FormDataEntryValue | null) {
  const path = String(value ?? "/favorites");
  return path.startsWith("/") && !path.startsWith("//") ? path : "/favorites";
}

async function owner() {
  const session = await getAuthSession();
  if (!session.authenticated || !session.userId) redirect("/auth/sign-in");
  return ensureUserProfile(session.userId, session.email);
}

export async function addFavoriteAction(formData: FormData) {
  const kind = kindOf(formData.get("kind"));
  const entityId = String(formData.get("entityId") ?? "");
  if (!kind || !/^[0-9a-f-]{36}$/i.test(entityId)) return;
  const profile = await owner();
  await withFavoriteSql((sql) => insertOwnedFavorite(sql, profile.id, kind, entityId));
  revalidatePath(returnPath(formData.get("return")));
  revalidatePath("/favorites");
  revalidatePath("/calendar");
}

export async function removeFavoriteAction(formData: FormData) {
  const favoriteId = String(formData.get("favoriteId") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(favoriteId)) return;
  const profile = await owner();
  await withFavoriteSql((sql) => deleteOwnedFavorite(sql, profile.id, favoriteId));
  revalidatePath(returnPath(formData.get("return")));
  revalidatePath("/favorites");
  revalidatePath("/calendar");
}
