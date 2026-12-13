import { and, asc, count, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { countries, playerNationalities, players, teams } from "@/lib/db/schema/core";
import { transfers } from "@/lib/db/schema/history";
import { isCompetitionSlug } from "@/lib/football/competition-centre";
import { isMatchId } from "@/lib/football/match-centre";
import { presentFee, verificationLabel } from "@/lib/transfers/collection";

export const TRANSFER_PAGE_SIZE = 24;

export async function loadTransferDirectory(input: { q: string | null; clubId: string | null; player: string | null; countryId: string | null; type: string | null; from: string | null; to: string | null; page: number }) {
  const db = getDb();
  const filters = [sql`true`];
  const term = input.q?.slice(0, 80).replace(/[%_]/g, "").trim();
  if (term) filters.push(ilike(players.displayName, `%${term}%`));
  if (input.clubId && isMatchId(input.clubId)) filters.push(or(eq(transfers.fromTeamId, input.clubId), eq(transfers.toTeamId, input.clubId))!);
  if (input.player && isCompetitionSlug(input.player)) filters.push(eq(players.slug, input.player));
  if (input.countryId && isMatchId(input.countryId)) filters.push(sql`exists (select 1 from core.player_nationalities n where n.player_id = core.players.id and n.country_id = ${input.countryId}::uuid)`);
  if (input.type) filters.push(eq(transfers.transferType, input.type.slice(0, 40)));
  if (input.from && /^\d{4}-\d{2}-\d{2}$/.test(input.from)) filters.push(sql`${transfers.effectiveDate} >= ${input.from}`);
  if (input.to && /^\d{4}-\d{2}-\d{2}$/.test(input.to)) filters.push(sql`${transfers.effectiveDate} <= ${input.to}`);
  const where = and(...filters);
  const [rows, total, types, clubs, nationalities, currencies] = await Promise.all([
    db.select({
      id: transfers.id, type: transfers.transferType, date: transfers.effectiveDate, amount: transfers.feeAmount, currency: transfers.feeCurrency, undisclosed: transfers.feeUndisclosed, confidence: transfers.confidence, source: transfers.sourceRef,
      player: players.displayName, playerSlug: players.slug,
    }).from(transfers).innerJoin(players, eq(players.id, transfers.playerId)).where(where).orderBy(desc(transfers.effectiveDate), desc(transfers.id)).limit(TRANSFER_PAGE_SIZE + 1).offset(Math.max(0, input.page - 1) * TRANSFER_PAGE_SIZE),
    db.select({ n: count() }).from(transfers).innerJoin(players, eq(players.id, transfers.playerId)).where(where),
    db.select({ type: transfers.transferType }).from(transfers).groupBy(transfers.transferType).orderBy(asc(transfers.transferType)),
    db.select({ id: teams.id, name: teams.name }).from(transfers).innerJoin(teams, or(eq(teams.id, transfers.fromTeamId), eq(teams.id, transfers.toTeamId))!).groupBy(teams.id, teams.name).orderBy(asc(teams.name)),
    db.select({ id: countries.id, name: countries.name }).from(transfers).innerJoin(playerNationalities, eq(playerNationalities.playerId, transfers.playerId)).innerJoin(countries, eq(countries.id, playerNationalities.countryId)).groupBy(countries.id, countries.name).orderBy(asc(countries.name)),
    db.select({ currency: transfers.feeCurrency }).from(transfers).where(sql`${transfers.feeAmount} is not null and ${transfers.feeCurrency} is not null`).groupBy(transfers.feeCurrency),
  ]);
  return {
    transfers: rows.slice(0, TRANSFER_PAGE_SIZE).map((row) => ({ ...row, fee: presentFee({ amount: row.amount, currency: row.currency, undisclosed: row.undisclosed }), status: verificationLabel(row.confidence) })),
    hasNext: rows.length > TRANSFER_PAGE_SIZE,
    total: Number(total[0]?.n ?? 0),
    types: types.map((row) => row.type),
    clubs,
    nationalities,
    feeFilter: currencies.length === 1,
  };
}

export async function loadTransfer(id: string) {
  if (!isMatchId(id)) return null;
  const db = getDb();
  const [row] = await db.select({
    id: transfers.id, type: transfers.transferType, announced: transfers.announcedDate, date: transfers.effectiveDate, amount: transfers.feeAmount, currency: transfers.feeCurrency, undisclosed: transfers.feeUndisclosed, confidence: transfers.confidence, source: transfers.sourceRef,
    player: players.displayName, playerSlug: players.slug, fromId: transfers.fromTeamId, toId: transfers.toTeamId,
  }).from(transfers).innerJoin(players, eq(players.id, transfers.playerId)).where(eq(transfers.id, id)).limit(1);
  if (!row) return null;
  const ids = [row.fromId, row.toId].filter((item): item is string => Boolean(item));
  const clubs = ids.length === 0 ? [] : await db.select({ id: teams.id, slug: teams.slug, name: teams.name, kind: teams.teamKind }).from(teams).where(inArray(teams.id, ids));
  return { ...row, fromClub: clubs.find((club) => club.id === row.fromId) ?? null, toClub: clubs.find((club) => club.id === row.toId) ?? null, fee: presentFee({ amount: row.amount, currency: row.currency, undisclosed: row.undisclosed }), status: verificationLabel(row.confidence) };
}

export async function loadPlayerTransfers(playerId: string) {
  const db = getDb();
  return db.select({ id: transfers.id, type: transfers.transferType, date: transfers.effectiveDate, amount: transfers.feeAmount, currency: transfers.feeCurrency, undisclosed: transfers.feeUndisclosed }).from(transfers).where(eq(transfers.playerId, playerId)).orderBy(desc(transfers.effectiveDate)).limit(20);
}

export async function loadClubTransfers(teamId: string) {
  const db = getDb();
  const rows = await db.select({
    id: transfers.id, type: transfers.transferType, date: transfers.effectiveDate, fromId: transfers.fromTeamId, toId: transfers.toTeamId, player: players.displayName, playerSlug: players.slug, amount: transfers.feeAmount, currency: transfers.feeCurrency, undisclosed: transfers.feeUndisclosed,
  }).from(transfers).innerJoin(players, eq(players.id, transfers.playerId)).where(or(eq(transfers.fromTeamId, teamId), eq(transfers.toTeamId, teamId))).orderBy(desc(transfers.effectiveDate)).limit(20);
  return rows.map((row) => ({ ...row, direction: row.toId === teamId ? "Incoming" : "Outgoing", fee: presentFee({ amount: row.amount, currency: row.currency, undisclosed: row.undisclosed }) }));
}
