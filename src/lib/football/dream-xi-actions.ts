"use server";

import { revalidatePath } from "next/cache";
import postgres from "postgres";
import { ensureUserProfile } from "@/lib/auth/profiles";
import { requireAuthSession } from "@/lib/auth/session";
import { getDirectDatabaseUrl } from "@/lib/db/urls";
import { squadDraftSchema } from "@/lib/football/dream-xi";
import { deleteOwnedSquad, duplicateVisibleSquad, saveOwnedSquad, type SquadSql } from "@/lib/football/dream-xi-store";

async function withSql<T>(fn: (sql: SquadSql) => Promise<T>) {
  const sql = postgres(getDirectDatabaseUrl(), { max: 1, idle_timeout: 5, connect_timeout: 20, onnotice: () => undefined });
  try {
    return await sql.begin((tx) => fn(tx));
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function owner() {
  const session = await requireAuthSession();
  return ensureUserProfile(session.userId!, session.email);
}

export async function saveDreamSquad(input: unknown) {
  const parsed = squadDraftSchema.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "That squad is not valid." };
  const profile = await owner();
  const saved = await withSql((sql) => saveOwnedSquad(sql, profile.id, parsed.data, parsed.data.id));
  revalidatePath("/dream-xi");
  revalidatePath(`/dream-xi/${saved.id}`);
  return { ok: true as const, id: saved.id, descriptionStored: saved.descriptionStored };
}

export async function deleteDreamSquad(squadId: string) {
  const profile = await owner();
  const removed = await withSql((sql) => deleteOwnedSquad(sql, profile.id, squadId));
  if (!removed) return { ok: false as const, error: "That squad cannot be deleted." };
  revalidatePath("/dream-xi");
  return { ok: true as const };
}

export async function duplicateDreamSquad(squadId: string) {
  const profile = await owner();
  const id = await withSql((sql) => duplicateVisibleSquad(sql, profile.id, squadId));
  if (!id) return { ok: false as const, error: "That squad cannot be copied." };
  revalidatePath("/dream-xi");
  return { ok: true as const, id };
}
