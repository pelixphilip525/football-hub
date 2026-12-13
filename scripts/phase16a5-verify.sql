select json_build_object(
  'server_addr', inet_server_addr()::text,
  'version', current_setting('server_version'),
  'database', current_database(),
  'matches', (select count(*)::int from matches.matches),
  'clubs', (select count(*)::int from core.teams where team_kind = 'club' and is_archived = false),
  'national_teams', (select count(*)::int from core.teams where team_kind = 'national' and is_archived = false),
  'players', (select count(*)::int from core.players where is_archived = false),
  'coaches', (select count(*)::int from core.coaches where is_archived = false),
  'stadiums', (select count(*)::int from core.stadiums where is_archived = false),
  'official_standings', (select count(*)::int from statistics.standings),
  'media_assets', (select count(*)::int from core.media_assets),
  'media_object_keys', (select count(*)::int from core.media_assets where object_key is not null and length(object_key) > 0),
  'media_digests', (select count(*)::int from core.media_assets where content_hash ~ '^[0-9a-fA-F]{64}$'),
  'media_bytes', (select coalesce(sum(byte_size), 0)::bigint from core.media_assets),
  'administrators', (select count(*)::int from jsonb_array_elements_text(coalesce((select value_json->'ids' from system.infrastructure_meta where key = 'auth.admin_supabase_user_ids'), '[]'::jsonb))),
  'schedules', (select count(*)::int from system.collection_schedules),
  'enabled_schedules', (select count(*)::int from system.collection_schedules where enabled),
  'news_articles', (select count(*)::int from history.news_articles),
  'audit_rows', (select count(*)::int from system.admin_audit),
  'foreign_keys', (select count(*)::int from pg_constraint where contype = 'f'),
  'invalid_foreign_keys', (select count(*)::int from pg_constraint where contype = 'f' and not convalidated),
  'operational_columns', (
    select count(*)::int from information_schema.columns
    where (table_schema, table_name, column_name) in (
      ('app','dream_xi_squads','description'),
      ('app','user_favorites','coach_id'),
      ('app','user_favorites','stadium_id'),
      ('core','media_assets','author'),
      ('core','media_assets','license_url'),
      ('system','api_credential_refs','cooldown_until'),
      ('system','api_credential_refs','last_success_at'),
      ('history','news_articles','id'),
      ('system','admin_audit','id'),
      ('system','collection_schedules','enabled')
    )
  ),
  'migration_hashes', (select coalesce(json_agg(hash order by created_at), '[]'::json) from drizzle.__drizzle_migrations),
  'tables', (
    select coalesce(json_agg(format('%s.%s', table_schema, table_name) order by table_schema, table_name), '[]'::json)
    from information_schema.tables
    where table_type = 'BASE TABLE'
      and table_schema in ('app','core','history','ingestion','matches','statistics','system')
  ),
  'representative_hits', json_build_object(
    'a2548010-33ae-462c-8b5f-a7b9404bb911', (select count(*)::int from core.teams where id = 'a2548010-33ae-462c-8b5f-a7b9404bb911'),
    '54e35fe0-af2c-4807-a0f7-d564d47d3615', (select count(*)::int from core.teams where id = '54e35fe0-af2c-4807-a0f7-d564d47d3615'),
    'd212e433-d98f-4559-90b8-02d4e5d0224d', (select count(*)::int from core.players where id = 'd212e433-d98f-4559-90b8-02d4e5d0224d'),
    'f277e7b1-4425-4342-8de2-e9978c7cd42c', (select count(*)::int from core.coaches where id = 'f277e7b1-4425-4342-8de2-e9978c7cd42c'),
    'e6de3e31-f31b-47f6-89c3-6142a336f935', (select count(*)::int from core.stadiums where id = 'e6de3e31-f31b-47f6-89c3-6142a336f935'),
    'fbd18876-5f4d-44d3-a226-b089b9af3915', (select count(*)::int from matches.matches where id = 'fbd18876-5f4d-44d3-a226-b089b9af3915'),
    '008481d8-242c-4dca-a363-e6e394e285ad', (select count(*)::int from core.media_assets where id = '008481d8-242c-4dca-a363-e6e394e285ad')
  )
);
