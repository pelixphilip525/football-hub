import { readFileSync } from "node:fs";

const sql = readFileSync("drizzle/0001_phase3_football_schema.sql", "utf8");
const creates = [...sql.matchAll(/CREATE TABLE "(\w+)"\."(\w+)"/g)].map(
  (m) => `${m[1]}.${m[2]}`,
);
const indexes = [...sql.matchAll(/CREATE (?:UNIQUE )?INDEX "([^"]+)"/g)].map(
  (m) => m[1],
);
const fks = [...sql.matchAll(/ADD CONSTRAINT "([^"]+)" FOREIGN KEY/g)].map(
  (m) => m[1],
);
const checks = [...sql.matchAll(/CONSTRAINT "([^"]+)" CHECK/g)].map((m) => m[1]);

console.log(
  JSON.stringify(
    {
      createTables: creates.length,
      tables: creates,
      indexes: indexes.length,
      indexNames: indexes,
      fks: fks.length,
      checks: checks.length,
      hasDrop: /\bDROP\b/i.test(sql) && !/ADD COLUMN IF NOT EXISTS/i.test(sql),
      hasDropKeyword: /\bDROP\b/i.test(sql),
      hasTruncate: /\bTRUNCATE\b/i.test(sql),
      hasAlterDrop: /DROP COLUMN|DROP TABLE/i.test(sql),
      createTableIfNotExists: /CREATE TABLE IF NOT EXISTS/i.test(sql),
      createIndexIfNotExists: /CREATE (?:UNIQUE )?INDEX IF NOT EXISTS/i.test(sql),
    },
    null,
    2,
  ),
);
