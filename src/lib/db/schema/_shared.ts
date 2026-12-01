import {
  boolean,
  integer,
  jsonb,
  numeric,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

/** UTC timestamps used across schemas. */
export const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
};

export const softArchive = {
  isArchived: boolean("is_archived").default(false).notNull(),
};

export const contentHash = text("content_hash");

export const moneyAmount = numeric("fee_amount", { precision: 14, scale: 2 });

export const providerPayload = jsonb("provider_payload").$type<Record<string, unknown>>();

export type EntityStatus = "active" | "inactive" | "merged" | "draft";

export const uuidPk = () => uuid("id").defaultRandom().primaryKey();

export const shortText = (name: string) => text(name);
export const intCol = (name: string) => integer(name);
export const smallIntCol = (name: string) => smallint(name);
