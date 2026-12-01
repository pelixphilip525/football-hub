import { readFileSync, writeFileSync } from "node:fs";

const path = "drizzle/0001_phase3_football_schema.sql";
let sql = readFileSync(path, "utf8");

const removals = [
  {
    re: /CREATE UNIQUE INDEX "entity_registry_canonical_key_unique"[\s\S]*?(?=--> statement-breakpoint|CREATE |-- |\z)/,
    comment:
      "-- entity_registry_canonical_key_unique already exists from Phase 2 (table CONSTRAINT).\n",
  },
  {
    re: /CREATE UNIQUE INDEX "infrastructure_meta_key_unique"[\s\S]*?(?=--> statement-breakpoint|CREATE |-- |\z)/,
    comment:
      "-- infrastructure_meta_key_unique already exists from Phase 2 (table CONSTRAINT).\n",
  },
  {
    re: /--> statement-breakpoint\s*\nCREATE UNIQUE INDEX "user_profiles_supabase_user_id_unique" ON "app"\."user_profiles" USING btree \("supabase_user_id"\);?\s*/,
    comment:
      "\n-- user_profiles_supabase_user_id_unique already exists from Phase 2 (table CONSTRAINT).\n",
  },
];

for (const { re, comment } of removals) {
  if (re.test(sql)) {
    sql = sql.replace(re, comment);
  }
}

writeFileSync(path, sql);
console.log(
  JSON.stringify({
    hasEntityRegistryUniqueCreate: /CREATE UNIQUE INDEX "entity_registry_canonical_key_unique"/.test(
      sql,
    ),
    hasInfraUniqueCreate: /CREATE UNIQUE INDEX "infrastructure_meta_key_unique"/.test(sql),
    hasUserProfilesUniqueCreate:
      /CREATE UNIQUE INDEX "user_profiles_supabase_user_id_unique"/.test(sql),
  }),
);
