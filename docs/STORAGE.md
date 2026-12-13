# Object storage (Cloudflare R2)

## Existing buckets

| Bucket | Access | Contents |
| --- | --- | --- |
| `football-hub-media` | Public optional | Player/coach photos, logos, stadiums, trophies, news thumbs |
| `football-hub-assets` | Public optional | Branding, banners, animations |
| `football-hub-history` | **Private** | Parquet archives, historical dumps |
| `football-hub-backups` | **Private** | `postgres/2026-12-03/phase64d1f-uefa-finalized.dump` SHA `a0de1346fd9a866880121b864349fb60913f860e52fb2ed4de036ca14f258ee0` (`backupRecoverable=false`). Prior `phase64d1-uefa-history.dump` SHA `b5dfaacfee2c2be752f63ed8bae075cbab5350befdc69effee8595f51e6d917b` is restore-verified. Do not delete restore databases or R2 objects. |

## Client

Server-side S3-compatible client: `src/lib/storage/client.ts` (`@aws-sdk/client-s3`).

Env:

- `R2_ACCOUNT_ID`, `R2_ENDPOINT`
- `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`
- Bucket names + `R2_MEDIA_PUBLIC_URL` / `R2_ASSETS_PUBLIC_URL`
- Optional `R2_PRIVATE_*` scoped credentials for private buckets
- `R2_MAX_UPLOAD_BYTES` (default 5 MiB)

## Services

| Service | Module |
| --- | --- |
| Upload | `uploadObject` |
| Retrieve | `retrieveObject` / `headObject` |
| Delete | `deleteObject` |
| Public URL helper | `getPublicObjectUrl` (media/assets only) |
| Private access | `getPrivateObjectSignedUrl` (history/backups) |
| Validation | MIME allow-list, size, safe object keys |
| Metadata | Sharp dimensions + SHA-256 |

History and backups must never be configured as public buckets. Private access uses short-lived signed URLs only.

## Ingestion storage guard (Phase 5)

`src/lib/ingestion/storage-guard.ts` compares measured Neon usage to `NEON_STORAGE_BUDGET_BYTES` and blocks **nonessential** ingest when usage ≥ 90%. No automatic deletion.

## Backup readiness

| Piece | Location |
| --- | --- |
| Manifest types | `src/lib/ingestion/backup.ts` |
| `pg_dump` / restore builders | `src/lib/ingestion/backup-ops.ts`, `pg-tools.ts` |
| Private R2 put/get | `src/lib/storage/backup-upload.ts` (not image MIME path) |
| Tool check | `npm run db:phase52-pg-tools` |
| Prepare / preview | `npm run db:phase52-backup-prepare` |
| Synthetic dry-run | `npm run db:phase51-backup-dryrun` |

**Format:** PostgreSQL custom (`pg_dump -Fc`) with `--no-owner --no-acl`, all application schemas + `drizzle` migration history, SHA-256 checksum, versioned manifest (size, migration hashes, createdAt). Object keys: `postgres/YYYY-MM-DD/{label}.dump`.

**Bucket:** `football-hub-backups` must stay **private**. Upload requires `OWNER_BACKUP_UPLOAD_APPROVAL=YES`. Never commit dump files. Never auto-delete existing backup objects.

**Phase 5.3 execution (2026-12-01 / restore 2026-12-02 UTC):**

| Item | Value |
| --- | --- |
| Tools | PostgreSQL 18.4 clients; Neon server 18.7 |
| Object key | `postgres/2026-12-01/phase53-primary.dump` |
| Size | 266,486 bytes (custom format) |
| SHA-256 | `9b2d90863100c359d3870b53c84d83d39cd910189772375f52b1f36f1b856fa0` |
| Bucket access | `private` (`football-hub-backups`) |
| Restore target | Branch `phase53-restore-verify`, DB `football_hub_restore_verify` |
| Restore duration | ~128.7 s |
| Restored DB size | ~11.8 MiB |
| Recoverable | **Yes** — isolated restore verified (`docs/ops/phase53-restore-evidence.json`) |

Commands:

- Dump/upload: `OWNER_BACKUP_DUMP_APPROVAL=YES OWNER_BACKUP_UPLOAD_APPROVAL=YES npm run db:phase52-backup-prepare -- --execute-local --primary --upload --verify-download [--label=name]`
- Restore verify: `npm run db:phase53-restore-verify`

Do not substitute plain SQL exports. Do not auto-delete the restore branch or R2 objects. Use unique `--label=` values so new dumps do not overwrite prior object keys.

### Phase 6.1 storage observation

Primary grew from ~12.8 MiB to ~14.8 MiB (~1.96 MiB) after the controlled import (still far below the 1 GiB planning budget).

### Phase 6.1.1 backup objects (private R2)

| Item | Object key | SHA-256 | Recoverable? |
| --- | --- | --- | --- |
| Prior Phase 5.3 | `postgres/2026-12-01/phase53-primary.dump` | `9b2d9086…` | Yes (isolated restore verified) |
| Pre-repair | `postgres/2026-12-02/phase611-pre-repair.dump` | `b06c0a7d1f94e0f522e25ac529759ac07545aa8d29319c96b0461d5908c5d1c4` | No — restore test not run |
| Post-repair | `postgres/2026-12-02/phase611-post-repair.dump` | `b141700b136e3e159d7b4ab92829da7550d7ac6cb301edeccda425df0871df91` | **Yes** — restored to `football_hub_phase611_restore` |

Primary size after club profile repair: ~14.85 MiB (+~48 KiB vs pre-repair). All dump objects retained. Prior restore DB `football_hub_restore_verify` preserved.

## Testing

```bash
npm test                 # skips live R2 when credentials missing
npm run infra:check      # live bucket + tiny PNG upload/retrieve when configured
```

Phase 2 live test uses a 1×1 PNG under `phase2-infra-check/` or `phase2-tests/` and deletes it afterward.

## Phase 6.5A branding

Eleven national-team emblems are in `football-hub-media` under `national-teams/{uuid}/emblem/{sha256}.webp`. Twenty-four player portraits are under `players/{uuid}/portrait/{sha256}.webp`. History and backup buckets stayed private. The private dump `postgres/2026-12-04/phase65a-football-branding.dump` does not contain those image bytes. It was restored into `football_hub_phase65a_branding_restore`. `backupRecoverable` is true for that database metadata. The Phase 6.5B dump remains checksum-verified and `backupRecoverable=false`. The Phase 6.5B.1 dump `postgres/2026-12-04/phase65b1-player-photographs.dump` was restored into `football_hub_phase65b1_player_media_restore` and is `backupRecoverable=true` for database metadata. The current-season dump `postgres/2026-12-11/current-season-pl-20261211.dump` is checksum-verified and restored on local PostgreSQL 18.4 into `football_hub_restore_20261211`. Its SHA-256 remains `39342d96fc78eb7ae1c5eda68542260306dc53eebe76e652e5987bd14d80bab6`. `backupRecoverable` is true for that partial-target recovery. A later error-free restore into empty `football_hub_restore_20261212` matched the same counts. Its transformed SQL SHA-256 is `00e10d3322dfcf5b2652b25867ed38d54a7b4580122faea2ef297360e8a710cd`. The original dump SHA-256 is unchanged. The recorded Neon stressed reserve, 39,086,440 bytes, is smaller than the 59,219,968-byte production SQL database, so another cloud copy was not created. After migrations 0002 and 0003, production SQL size was 59,408,384 bytes. The 2026-12-12 post-migration dump measured 59,432,960 bytes and is checksum-verified at `postgres/2026-12-12/phase16a3-post-migration.dump`. It was restored without errors into local `football_hub_postmigration_20261212` on PostgreSQL 18.4 at 127.0.0.1. The transformed SQL SHA-256 is `a3c5d30c66356f4693f3cd37e1d3dc1bc3a1003b48a9dba89b3bb828b4bf26c2` after removing 741 `pg_attver` lines. Image bytes stay in R2 and were hash-checked separately. No R2 object was deleted.

## Phase 3 media metadata

`core.media_assets` / `entity_media` store R2 keys, hashes, licenses, dimensions — not binary blobs. Cold historical datasets belong in private `football-hub-history` as Parquet (future phases). Phase 15C administration shows license, attribution, dimensions, and checksum status. Previews go through `/media/assets/[id]`. Object keys and signed private URLs are not rendered. `author` and `license_url` are stored columns and are currently empty on the imported assets. Attribution text remains the stored credit. Resume state uses `ingestion.sync_checkpoints`. Collection stays disabled.

## Neon database storage budget

| Setting | Default |
| --- | --- |
| `NEON_STORAGE_BUDGET_BYTES` | `1073741824` (1 GiB) |
| Planning thresholds | 60% / 75% / 85% / 90% (informational → restrict nonessential ingest) |

Never auto-delete rows or objects for budget pressure. Never create extra Neon projects for free-tier pressure.

Phase 4 exposes `evaluateApiStorageGate` / restriction helpers for future Phase 5–6 ingestion. Engine itself does not write football datasets.

### Phase 3.4 primary measurement (empty football data)

| Moment | `pg_database_size` | % of 1 GiB |
| --- | --- | --- |
| Pre-migrate (Phase 2 only) | 8,683,520 | 0.81% |
| Post-migrate (Phase 3 applied) | 12,148,736 | 1.13% |

Schema growth after migrate is dominated by empty table + index catalog overhead (especially `core`). R2 `football-hub-backups` remains available for future dump workflows; Neon Instant Restore covers short-window DB recovery without paid infrastructure.
