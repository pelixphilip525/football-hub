import { writeFileSync } from "node:fs";
import { loadLocalEnv } from "../src/lib/env/load-local";

loadLocalEnv();

import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";

async function main() {
  const { primary, test } = openPrimaryAndTestTargets();
  try {
    const [row] = await primary.sql<{
      tables: string[];
      clubs: number;
      national: number;
      players: number;
      coaches: number;
      stadiums: number;
      matches: number;
      media: number;
      media_hashed: number;
      media_keyed: number;
      media_bytes: string;
      fk: number;
      fk_invalid: number;
      hashes: string[];
      liverpool: string | null;
      england: string | null;
      player: string | null;
      coach: string | null;
      stadium: string | null;
      match: string | null;
      media_id: string | null;
    }[]>`
      select
        (select coalesce(array_agg(table_schema || '.' || table_name order by table_schema, table_name), '{}')
          from information_schema.tables
          where table_schema in ('core', 'matches')
            and table_name in ('matches', 'teams', 'players', 'coaches', 'stadiums', 'media_assets')) as tables,
        (select count(*)::int from core.teams where team_kind = 'club') as clubs,
        (select count(*)::int from core.teams where team_kind = 'national') as national,
        (select count(*)::int from core.players) as players,
        (select count(*)::int from core.coaches) as coaches,
        (select count(*)::int from core.stadiums) as stadiums,
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from core.media_assets) as media,
        (select count(*)::int from core.media_assets where content_hash is not null) as media_hashed,
        (select count(*)::int from core.media_assets where object_key is not null and object_key not like 'http%') as media_keyed,
        (select coalesce(sum(byte_size), 0)::text from core.media_assets) as media_bytes,
        (select count(*)::int from pg_constraint where contype = 'f') as fk,
        (select count(*)::int from pg_constraint where contype = 'f' and not convalidated) as fk_invalid,
        (select coalesce(array_agg(hash order by created_at), '{}') from drizzle.__drizzle_migrations) as hashes,
        (select id::text from core.teams where slug = 'liverpool-fc' and team_kind = 'club' limit 1) as liverpool,
        (select id::text from core.teams where team_kind = 'national' and slug is not null order by slug limit 1) as england,
        (select id::text from core.players where slug is not null order by slug limit 1) as player,
        (select id::text from core.coaches order by slug limit 1) as coach,
        (select id::text from core.stadiums order by slug limit 1) as stadium,
        (select id::text from matches.matches order by kickoff_at nulls last, id limit 1) as match,
        (select id::text from core.media_assets order by id limit 1) as media_id
    `;
    writeFileSync(".restore/expected.json", JSON.stringify(row, null, 2));
    const quote = (value: string | null) => {
      if (!value) return "null";
      if (!/^[0-9a-f-]{36}$/i.test(value)) throw new Error("unexpected id");
      return `'${value}'`;
    };
    writeFileSync(".restore/verify.sql", `
select current_database() as database_name, current_setting('server_version') as server_version, coalesce(inet_server_addr()::text, 'local') as server_addr;
select table_schema || '.' || table_name as relation
from information_schema.tables
where table_schema in ('core', 'matches', 'app', 'system', 'ingestion', 'history', 'drizzle')
  and table_name in ('matches', 'teams', 'players', 'coaches', 'stadiums', 'media_assets', '__drizzle_migrations')
order by 1;
select
  (select count(*)::int from core.teams where team_kind = 'club') as clubs,
  (select count(*)::int from core.teams where team_kind = 'national') as national_teams,
  (select count(*)::int from core.players) as players,
  (select count(*)::int from core.coaches) as coaches,
  (select count(*)::int from core.stadiums) as stadiums,
  (select count(*)::int from matches.matches) as matches,
  (select count(*)::int from core.media_assets) as media_assets,
  (select count(*)::int from core.media_assets where content_hash is not null) as media_hashed,
  (select count(*)::int from core.media_assets where object_key is not null and object_key not like 'http%') as media_private_keys,
  (select coalesce(sum(byte_size), 0)::bigint from core.media_assets) as media_bytes,
  (select count(*)::int from pg_constraint where contype = 'f') as foreign_keys,
  (select count(*)::int from pg_constraint where contype = 'f' and not convalidated) as invalid_foreign_keys;
select hash from drizzle.__drizzle_migrations order by created_at;
select
  (select count(*)::int from core.teams where id = ${quote(row?.liverpool ?? null)}::uuid) as liverpool,
  (select count(*)::int from core.teams where id = ${quote(row?.england ?? null)}::uuid) as england,
  (select count(*)::int from core.players where id = ${quote(row?.player ?? null)}::uuid) as player,
  (select count(*)::int from core.coaches where id = ${quote(row?.coach ?? null)}::uuid) as coach,
  (select count(*)::int from core.stadiums where id = ${quote(row?.stadium ?? null)}::uuid) as stadium,
  (select count(*)::int from matches.matches where id = ${quote(row?.match ?? null)}::uuid) as match,
  (select count(*)::int from core.media_assets where id = ${quote(row?.media_id ?? null)}::uuid) as media;
`);
    console.log(JSON.stringify({ wrote: true, matches: row?.matches, media: row?.media, tables: row?.tables }));
  } finally {
    await test.end();
    await primary.end();
  }
}

main();
