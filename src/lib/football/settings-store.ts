import { asc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { competitions } from "@/lib/db/schema/core";
import { userPreferences, userProfiles } from "@/lib/db/schema/app";
import { safeTimeZone } from "@/lib/football/calendar";

export type AccountPreferences = {
  displayName: string;
  email: string;
  theme: "dark" | "light" | "system";
  timezone: string;
  dateFormat: "iso" | "dmy" | "mdy";
  timeFormat: "24" | "12";
  competitionId: string | null;
};

function themeOf(value: string | null | undefined): AccountPreferences["theme"] {
  return value === "light" || value === "dark" || value === "system" ? value : "system";
}

function dateOf(value: unknown): AccountPreferences["dateFormat"] {
  return value === "dmy" || value === "mdy" || value === "iso" ? value : "iso";
}

function timeOf(value: unknown): AccountPreferences["timeFormat"] {
  return value === "12" ? "12" : "24";
}

export function formatPreferenceDate(date: Date, format: AccountPreferences["dateFormat"]) {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  if (format === "dmy") return `${day}/${month}/${year}`;
  if (format === "mdy") return `${month}/${day}/${year}`;
  return `${year}-${month}-${day}`;
}

export function formatPreferenceTime(date: Date, format: AccountPreferences["timeFormat"]) {
  const hours = date.getUTCHours();
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  if (format === "24") return `${String(hours).padStart(2, "0")}:${minutes}`;
  const hour = hours % 12 || 12;
  return `${hour}:${minutes} ${hours < 12 ? "AM" : "PM"}`;
}

export async function loadOwnSettings(profileId: string, email: string): Promise<AccountPreferences> {
  const db = getDb();
  const [profile] = await db.select({
    displayName: userProfiles.displayName,
    timezone: userProfiles.timezone,
  }).from(userProfiles).where(eq(userProfiles.id, profileId)).limit(1);
  const [prefs] = await db.select({
    theme: userPreferences.theme,
    competitions: userPreferences.preferredCompetitionIds,
    settings: userPreferences.settingsJson,
  }).from(userPreferences).where(eq(userPreferences.userProfileId, profileId)).limit(1);
  const settings = prefs?.settings ?? {};
  const competitionId = prefs?.competitions?.[0] ?? null;
  return {
    displayName: profile?.displayName ?? "",
    email,
    theme: themeOf(prefs?.theme),
    timezone: safeTimeZone(profile?.timezone),
    dateFormat: dateOf(settings.dateFormat),
    timeFormat: timeOf(settings.timeFormat),
    competitionId,
  };
}

export async function saveOwnSettings(profileId: string, input: Omit<AccountPreferences, "email">) {
  const db = getDb();
  const now = new Date();
  await db.update(userProfiles).set({
    displayName: input.displayName || null,
    timezone: safeTimeZone(input.timezone),
    updatedAt: now,
  }).where(eq(userProfiles.id, profileId));
  const values = {
    userProfileId: profileId,
    theme: input.theme,
    preferredCompetitionIds: input.competitionId ? [input.competitionId] : [],
    settingsJson: { dateFormat: input.dateFormat, timeFormat: input.timeFormat },
    updatedAt: now,
  };
  await db.insert(userPreferences).values(values).onConflictDoUpdate({
    target: userPreferences.userProfileId,
    set: values,
  });
}

export async function loadPreferenceCompetitions() {
  const db = getDb();
  return db.select({ id: competitions.id, name: competitions.name, slug: competitions.slug }).from(competitions).where(eq(competitions.isArchived, false)).orderBy(asc(competitions.name)).limit(40);
}
