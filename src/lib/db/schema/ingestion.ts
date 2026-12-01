import {
  boolean,
  index,
  integer,
  jsonb,
  pgSchema,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { entityRegistry } from "./core";
import { timestamps } from "./_shared";

export const ingestionSchema = pgSchema("ingestion");

export const syncCheckpoints = ingestionSchema.table(
  "sync_checkpoints",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workload: text("workload").notNull(),
    provider: text("provider").notNull(),
    cursor: text("cursor"),
    status: text("status").notNull().default("idle"),
    coverageJson: jsonb("coverage_json").$type<Record<string, unknown>>(),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("sync_checkpoints_workload_provider_unique").on(t.workload, t.provider),
  ],
);

export const providers = ingestionSchema.table(
  "providers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: text("code").notNull(),
    displayName: text("display_name").notNull(),
    websiteUrl: text("website_url"),
    isActive: boolean("is_active").default(true).notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex("providers_code_unique").on(t.code)],
);

export const externalEntityIds = ingestionSchema.table(
  "external_entity_ids",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    providerCode: text("provider_code").notNull(),
    entityKind: text("entity_kind").notNull(),
    externalId: text("external_id").notNull(),
    canonicalEntityId: uuid("canonical_entity_id")
      .notNull()
      .references(() => entityRegistry.id, { onDelete: "cascade" }),
    confidence: text("confidence").default("high"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("external_entity_ids_provider_unique").on(
      t.providerCode,
      t.entityKind,
      t.externalId,
    ),
    index("external_entity_ids_canonical_idx").on(t.canonicalEntityId),
  ],
);

export const entityAliases = ingestionSchema.table(
  "entity_aliases",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    canonicalEntityId: uuid("canonical_entity_id")
      .notNull()
      .references(() => entityRegistry.id, { onDelete: "cascade" }),
    alias: text("alias").notNull(),
    aliasNormalized: text("alias_normalized").notNull(),
    languageCode: text("language_code"),
    source: text("source"),
    ...timestamps,
  },
  (t) => [
    index("entity_aliases_normalized_idx").on(t.aliasNormalized),
    index("entity_aliases_entity_idx").on(t.canonicalEntityId),
  ],
);

export const sourceProvenance = ingestionSchema.table(
  "source_provenance",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    canonicalEntityId: uuid("canonical_entity_id").references(() => entityRegistry.id, {
      onDelete: "cascade",
    }),
    recordKind: text("record_kind").notNull(),
    recordId: text("record_id").notNull(),
    providerCode: text("provider_code").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }),
    contentHash: text("content_hash"),
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    ...timestamps,
  },
  (t) => [
    index("source_provenance_record_idx").on(t.recordKind, t.recordId),
    index("source_provenance_provider_idx").on(t.providerCode, t.fetchedAt),
  ],
);

export const providerCoverage = ingestionSchema.table(
  "provider_coverage",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    providerCode: text("provider_code").notNull(),
    competitionExternalId: text("competition_external_id"),
    seasonLabel: text("season_label"),
    category: text("category").notNull(),
    isAvailable: boolean("is_available").default(true).notNull(),
    notes: text("notes"),
    ...timestamps,
  },
  (t) => [
    index("provider_coverage_provider_idx").on(t.providerCode, t.category),
  ],
);

export const dataConflicts = ingestionSchema.table(
  "data_conflicts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    entityKind: text("entity_kind").notNull(),
    canonicalEntityId: uuid("canonical_entity_id").references(() => entityRegistry.id, {
      onDelete: "set null",
    }),
    fieldName: text("field_name"),
    status: text("status").notNull().default("open"),
    leftProvider: text("left_provider"),
    rightProvider: text("right_provider"),
    leftValue: jsonb("left_value"),
    rightValue: jsonb("right_value"),
    resolution: text("resolution"),
    ...timestamps,
  },
  (t) => [
    index("data_conflicts_status_idx").on(t.status, t.entityKind),
  ],
);

export const entityMerges = ingestionSchema.table(
  "entity_merges",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    entityKind: text("entity_kind").notNull(),
    survivingEntityId: uuid("surviving_entity_id")
      .notNull()
      .references(() => entityRegistry.id, { onDelete: "restrict" }),
    mergedEntityId: uuid("merged_entity_id")
      .notNull()
      .references(() => entityRegistry.id, { onDelete: "restrict" }),
    reason: text("reason"),
    isReversed: boolean("is_reversed").default(false).notNull(),
    reversedAt: timestamp("reversed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("entity_merges_surviving_idx").on(t.survivingEntityId)],
);

export const importBatches = ingestionSchema.table(
  "import_batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    providerCode: text("provider_code").notNull(),
    workload: text("workload").notNull(),
    status: text("status").notNull().default("pending"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    recordsIn: integer("records_in").default(0),
    recordsUpserted: integer("records_upserted").default(0),
    recordsUnchanged: integer("records_unchanged").default(0),
    recordsFailed: integer("records_failed").default(0),
    ...timestamps,
  },
  (t) => [index("import_batches_status_idx").on(t.status, t.providerCode)],
);

export const importErrors = ingestionSchema.table(
  "import_errors",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => importBatches.id, { onDelete: "cascade" }),
    errorCode: text("error_code"),
    message: text("message").notNull(),
    recordRef: text("record_ref"),
    payload: jsonb("payload"),
    ...timestamps,
  },
  (t) => [index("import_errors_batch_idx").on(t.batchId)],
);
