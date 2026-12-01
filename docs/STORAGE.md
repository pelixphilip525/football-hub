# Object storage (Cloudflare R2)

## Existing buckets

| Bucket | Access | Contents |
| --- | --- | --- |
| `football-hub-media` | Public optional | Player/coach photos, logos, stadiums, trophies, news thumbs |
| `football-hub-assets` | Public optional | Branding, banners, animations |
| `football-hub-history` | **Private** | Parquet archives, historical dumps |
| `football-hub-backups` | **Private** | DB backups / recovery |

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

**Status:** implementation ready; **not verified recoverable** until PG18 clients are installed, dump/upload approved, and restore succeeds on a disposable non-primary target (`buildIsolatedRestorePlan`). Do not substitute plain SQL exports.

## Testing

```bash
npm test                 # skips live R2 when credentials missing
npm run infra:check      # live bucket + tiny PNG upload/retrieve when configured
```

Phase 2 live test uses a 1×1 PNG under `phase2-infra-check/` or `phase2-tests/` and deletes it afterward.

## Phase 3 media metadata

`core.media_assets` / `entity_media` store R2 keys, hashes, licenses, dimensions — not binary blobs. Cold historical datasets belong in private `football-hub-history` as Parquet (future phases).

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
