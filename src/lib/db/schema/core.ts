import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { softArchive, timestamps } from "./_shared";

export const coreSchema = pgSchema("core");

/** Canonical entity registry — extended in Phase 3 (additive columns). */
export const entityRegistry = coreSchema.table(
  "entity_registry",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    entityKind: text("entity_kind").notNull(),
    canonicalKey: text("canonical_key").notNull(),
    slug: text("slug"),
    displayName: text("display_name"),
    status: text("status").notNull().default("active"),
    mergedIntoId: uuid("merged_into_id"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("entity_registry_canonical_key_unique").on(t.canonicalKey),
    index("entity_registry_kind_status_idx").on(t.entityKind, t.status),
    index("entity_registry_slug_idx").on(t.slug),
  ],
);

export const confederations = coreSchema.table("confederations", {
  id: uuid("id").defaultRandom().primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  ...timestamps,
});

export const regions = coreSchema.table("regions", {
  id: uuid("id").defaultRandom().primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  ...timestamps,
});

export const countries = coreSchema.table(
  "countries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    iso2: text("iso2").notNull(),
    iso3: text("iso3"),
    name: text("name").notNull(),
    officialName: text("official_name"),
    regionId: uuid("region_id").references(() => regions.id, { onDelete: "set null" }),
    confederationId: uuid("confederation_id").references(() => confederations.id, {
      onDelete: "set null",
    }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("countries_iso2_unique").on(t.iso2),
    index("countries_name_idx").on(t.name),
  ],
);

export const seasons = coreSchema.table(
  "seasons",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    label: text("label").notNull(),
    startYear: smallint("start_year").notNull(),
    endYear: smallint("end_year").notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex("seasons_label_unique").on(t.label)],
);

export const competitions = coreSchema.table(
  "competitions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    entityId: uuid("entity_id")
      .notNull()
      .references(() => entityRegistry.id, { onDelete: "restrict" }),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    shortName: text("short_name"),
    competitionType: text("competition_type").notNull(),
    format: text("format"),
    countryId: uuid("country_id").references(() => countries.id, { onDelete: "set null" }),
    confederationId: uuid("confederation_id").references(() => confederations.id, {
      onDelete: "set null",
    }),
    gender: text("gender").default("male"),
    tier: smallint("tier"),
    isFeatured: boolean("is_featured").default(false).notNull(),
    ...softArchive,
    ...timestamps,
  },
  (t) => [
    uniqueIndex("competitions_slug_unique").on(t.slug),
    uniqueIndex("competitions_entity_unique").on(t.entityId),
    index("competitions_type_country_idx").on(t.competitionType, t.countryId),
  ],
);

export const competitionSeasons = coreSchema.table(
  "competition_seasons",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    competitionId: uuid("competition_id")
      .notNull()
      .references(() => competitions.id, { onDelete: "cascade" }),
    seasonId: uuid("season_id")
      .notNull()
      .references(() => seasons.id, { onDelete: "restrict" }),
    name: text("name"),
    startDate: date("start_date"),
    endDate: date("end_date"),
    isCurrent: boolean("is_current").default(false).notNull(),
    rulesJson: jsonb("rules_json").$type<Record<string, unknown>>(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("competition_seasons_comp_season_unique").on(t.competitionId, t.seasonId),
    index("competition_seasons_current_idx").on(t.competitionId, t.isCurrent),
  ],
);

export const competitionStages = coreSchema.table(
  "competition_stages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    competitionSeasonId: uuid("competition_season_id")
      .notNull()
      .references(() => competitionSeasons.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    name: text("name").notNull(),
    stageType: text("stage_type").notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("competition_stages_season_code_unique").on(t.competitionSeasonId, t.code),
    index("competition_stages_season_idx").on(t.competitionSeasonId, t.sortOrder),
  ],
);

export const competitionGroups = coreSchema.table(
  "competition_groups",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stageId: uuid("stage_id")
      .notNull()
      .references(() => competitionStages.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    name: text("name").notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex("competition_groups_stage_code_unique").on(t.stageId, t.code)],
);

export const teams = coreSchema.table(
  "teams",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    entityId: uuid("entity_id")
      .notNull()
      .references(() => entityRegistry.id, { onDelete: "restrict" }),
    teamKind: text("team_kind").notNull(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    shortName: text("short_name"),
    countryId: uuid("country_id").references(() => countries.id, { onDelete: "set null" }),
    confederationId: uuid("confederation_id").references(() => confederations.id, {
      onDelete: "set null",
    }),
    status: text("status").notNull().default("active"),
    foundedDate: date("founded_date"),
    ...softArchive,
    ...timestamps,
  },
  (t) => [
    uniqueIndex("teams_slug_unique").on(t.slug),
    uniqueIndex("teams_entity_unique").on(t.entityId),
    index("teams_kind_country_idx").on(t.teamKind, t.countryId),
    check("teams_kind_check", sql`${t.teamKind} IN ('club', 'national')`),
  ],
);

export const teamNames = coreSchema.table(
  "team_names",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    nameType: text("name_type").notNull().default("alias"),
    languageCode: text("language_code"),
    validFrom: date("valid_from"),
    validTo: date("valid_to"),
    ...timestamps,
  },
  (t) => [index("team_names_team_idx").on(t.teamId)],
);

export const nationalTeamProfiles = coreSchema.table("national_team_profiles", {
  teamId: uuid("team_id")
    .primaryKey()
    .references(() => teams.id, { onDelete: "cascade" }),
  fifaCode: text("fifa_code"),
  associationName: text("association_name"),
  ...timestamps,
});

export const competitionParticipants = coreSchema.table(
  "competition_participants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    competitionSeasonId: uuid("competition_season_id")
      .notNull()
      .references(() => competitionSeasons.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "restrict" }),
    groupId: uuid("group_id").references(() => competitionGroups.id, {
      onDelete: "set null",
    }),
    seed: smallint("seed"),
    status: text("status").notNull().default("active"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("competition_participants_unique").on(t.competitionSeasonId, t.teamId),
    index("competition_participants_team_idx").on(t.teamId),
  ],
);

export const stadiums = coreSchema.table(
  "stadiums",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    entityId: uuid("entity_id")
      .notNull()
      .references(() => entityRegistry.id, { onDelete: "restrict" }),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    city: text("city"),
    countryId: uuid("country_id").references(() => countries.id, { onDelete: "set null" }),
    capacity: integer("capacity"),
    openedDate: date("opened_date"),
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    ...softArchive,
    ...timestamps,
  },
  (t) => [
    uniqueIndex("stadiums_slug_unique").on(t.slug),
    uniqueIndex("stadiums_entity_unique").on(t.entityId),
    index("stadiums_country_idx").on(t.countryId),
  ],
);

export const stadiumNames = coreSchema.table(
  "stadium_names",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stadiumId: uuid("stadium_id")
      .notNull()
      .references(() => stadiums.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    validFrom: date("valid_from"),
    validTo: date("valid_to"),
    ...timestamps,
  },
  (t) => [index("stadium_names_stadium_idx").on(t.stadiumId)],
);

export const teamStadiums = coreSchema.table(
  "team_stadiums",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    stadiumId: uuid("stadium_id")
      .notNull()
      .references(() => stadiums.id, { onDelete: "restrict" }),
    isPrimary: boolean("is_primary").default(false).notNull(),
    validFrom: date("valid_from"),
    validTo: date("valid_to"),
    ...timestamps,
  },
  (t) => [
    index("team_stadiums_team_idx").on(t.teamId),
    index("team_stadiums_stadium_idx").on(t.stadiumId),
  ],
);

export const clubProfiles = coreSchema.table("club_profiles", {
  teamId: uuid("team_id")
    .primaryKey()
    .references(() => teams.id, { onDelete: "cascade" }),
  city: text("city"),
  venueStadiumId: uuid("venue_stadium_id").references(() => stadiums.id, {
    onDelete: "set null",
  }),
  websiteUrl: text("website_url"),
  ...timestamps,
});

export const players = coreSchema.table(
  "players",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    entityId: uuid("entity_id")
      .notNull()
      .references(() => entityRegistry.id, { onDelete: "restrict" }),
    slug: text("slug").notNull(),
    fullName: text("full_name").notNull(),
    displayName: text("display_name").notNull(),
    dateOfBirth: date("date_of_birth"),
    placeOfBirth: text("place_of_birth"),
    heightCm: smallint("height_cm"),
    weightKg: smallint("weight_kg"),
    preferredFoot: text("preferred_foot"),
    status: text("status").notNull().default("active"),
    ...softArchive,
    ...timestamps,
  },
  (t) => [
    uniqueIndex("players_slug_unique").on(t.slug),
    uniqueIndex("players_entity_unique").on(t.entityId),
    index("players_display_name_idx").on(t.displayName),
    index("players_dob_idx").on(t.dateOfBirth),
  ],
);

export const playerNationalities = coreSchema.table(
  "player_nationalities",
  {
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    countryId: uuid("country_id")
      .notNull()
      .references(() => countries.id, { onDelete: "restrict" }),
    isPrimary: boolean("is_primary").default(false).notNull(),
  },
  (t) => [primaryKey({ columns: [t.playerId, t.countryId] })],
);

export const playerPositions = coreSchema.table(
  "player_positions",
  {
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    positionCode: text("position_code").notNull(),
    isPrimary: boolean("is_primary").default(false).notNull(),
  },
  (t) => [primaryKey({ columns: [t.playerId, t.positionCode] })],
);

/** Temporal squad membership — current club derived from open-ended rows. */
export const playerSeasonMemberships = coreSchema.table(
  "player_season_memberships",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    playerId: uuid("player_id")
      .notNull()
      .references(() => players.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "restrict" }),
    competitionSeasonId: uuid("competition_season_id").references(() => competitionSeasons.id, {
      onDelete: "set null",
    }),
    shirtNumber: smallint("shirt_number"),
    role: text("role").default("player"),
    startDate: date("start_date").notNull(),
    endDate: date("end_date"),
    ...timestamps,
  },
  (t) => [
    index("player_memberships_player_start_idx").on(t.playerId, t.startDate),
    index("player_memberships_team_idx").on(t.teamId, t.startDate),
    index("player_memberships_open_idx").on(t.playerId).where(sql`${t.endDate} IS NULL`),
  ],
);

export const coaches = coreSchema.table(
  "coaches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    entityId: uuid("entity_id")
      .notNull()
      .references(() => entityRegistry.id, { onDelete: "restrict" }),
    slug: text("slug").notNull(),
    fullName: text("full_name").notNull(),
    displayName: text("display_name").notNull(),
    dateOfBirth: date("date_of_birth"),
    status: text("status").notNull().default("active"),
    ...softArchive,
    ...timestamps,
  },
  (t) => [
    uniqueIndex("coaches_slug_unique").on(t.slug),
    uniqueIndex("coaches_entity_unique").on(t.entityId),
    index("coaches_display_name_idx").on(t.displayName),
  ],
);

export const coachNationalities = coreSchema.table(
  "coach_nationalities",
  {
    coachId: uuid("coach_id")
      .notNull()
      .references(() => coaches.id, { onDelete: "cascade" }),
    countryId: uuid("country_id")
      .notNull()
      .references(() => countries.id, { onDelete: "restrict" }),
    isPrimary: boolean("is_primary").default(false).notNull(),
  },
  (t) => [primaryKey({ columns: [t.coachId, t.countryId] })],
);

export const coachAppointments = coreSchema.table(
  "coach_appointments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    coachId: uuid("coach_id")
      .notNull()
      .references(() => coaches.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "restrict" }),
    role: text("role").notNull().default("head_coach"),
    startDate: date("start_date").notNull(),
    endDate: date("end_date"),
    ...timestamps,
  },
  (t) => [
    index("coach_appointments_coach_idx").on(t.coachId, t.startDate),
    index("coach_appointments_team_idx").on(t.teamId, t.startDate),
  ],
);

export const mediaAssets = coreSchema.table(
  "media_assets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bucketKind: text("bucket_kind").notNull(),
    objectKey: text("object_key").notNull(),
    mediaCategory: text("media_category").notNull(),
    mimeType: text("mime_type"),
    byteSize: integer("byte_size"),
    width: integer("width"),
    height: integer("height"),
    contentHash: text("content_hash"),
    sourceUrl: text("source_url"),
    license: text("license"),
    licenseUrl: text("license_url"),
    author: text("author"),
    attribution: text("attribution"),
    sourceProvider: text("source_provider"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("media_assets_bucket_key_unique").on(t.bucketKind, t.objectKey),
    index("media_assets_hash_idx").on(t.contentHash),
  ],
);

export const entityMedia = coreSchema.table(
  "entity_media",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    entityId: uuid("entity_id")
      .notNull()
      .references(() => entityRegistry.id, { onDelete: "cascade" }),
    mediaAssetId: uuid("media_asset_id")
      .notNull()
      .references(() => mediaAssets.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("primary"),
    sortOrder: integer("sort_order").default(0).notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("entity_media_unique").on(t.entityId, t.mediaAssetId, t.role),
    index("entity_media_entity_idx").on(t.entityId),
  ],
);
