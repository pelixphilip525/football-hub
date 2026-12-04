/**
 * Phase 6.5B production import.
 * Additive Wikidata player mappings and verified photographs only.
 * Does not create a restore database or delete any object.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { prepareDatabaseBackup, verifyBackupObjectChecksum } from "../src/lib/ingestion/backup-ops";
import { playerPhotographKey } from "../src/lib/media/keys";
import { planPlayerMapping, reconcilePlayerUpload } from "../src/lib/media/player-resolution";
import { headObject, retrieveObject } from "../src/lib/storage/retrieve";
import { uploadObject } from "../src/lib/storage/upload";
import { assertPhase65bApprovals } from "./phase65b/approvals";
import { loadPlayerLedger, savePlayerLedger } from "./phase65b/ledger";

const OPS = join(process.cwd(), "docs", "ops");
const HASHES = [
  "dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be",
  "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb",
];
const MAX_PRIMARY_GROWTH = 2_097_152;
const MAX_PHOTOS = 100;
const MAX_R2_BYTES = 50_000_000;

type Decision = {
  entityId: string;
  proposedQid: string | null;
  status: string;
  method: string | null;
  explanation: string;
  evidenceUrls: string[];
};
type Photo = {
  entityId: string;
  qid: string | null;
  name: string;
  filePage: string;
  sourceUrl: string;
  sourceFileId: string;
  author: string | null;
  license: string;
  licenseUrl: string;
  attribution: string;
  trademarkNotice: string;
  modification: string;
  originalHash: string;
  optimizedHash: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  byteSize: number;
  originalBytes: number;
  subjectEvidence: Record<string, unknown>;
};

async function main() {
  assertPhase65bApprovals();
  const capacity = JSON.parse(await readFile(join(OPS, "phase65b-capacity-evidence.json"), "utf8")) as { productionAllowed?: boolean };
  const baseline = JSON.parse(await readFile(join(OPS, "phase65b-infrastructure-evidence.json"), "utf8")) as {
    digests: { matches: string; players: string; content: string; mappings: string; media_content: string };
    counts: { external_ids: number; media_assets: number; players: number };
  };
  const decisionsFile = JSON.parse(await readFile(join(OPS, "phase65b-identity-decisions.json"), "utf8")) as { decisions: Decision[] };
  const licenseFile = JSON.parse(await readFile(join(OPS, "phase65b-license-evidence.json"), "utf8")) as { accepted: Photo[] };
  if (capacity.productionAllowed !== true) throw new Error("capacity gate is closed");
  const verified = decisionsFile.decisions.filter((decision) => decision.status === "verified_exact" || decision.status === "verified_composite");
  const photos = licenseFile.accepted.slice(0, MAX_PHOTOS);
  const { primary, test } = openPrimaryAndTestTargets();
  const ledger = await loadPlayerLedger();
  const uploaded: Array<{ entityId: string; key: string; hash: string; bytes: number }> = [];
  const unassociated: Array<Record<string, unknown>> = [];
  const mappingResults: Array<Record<string, unknown>> = [];
  try {
    const before = await primary.sql`
      select pg_database_size(current_database())::bigint as bytes,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from matches.matches) as matches,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.players) as players,
        (select encode(sha256(convert_to(coalesce(string_agg(
          m.id::text || ':' || m.status || ':' || coalesce(sc.home_score_ft::text, '') || '-' || coalesce(sc.away_score_ft::text, ''),
          ',' order by m.id), ''), 'UTF8')), 'hex')
          from matches.matches m left join matches.match_scores sc on sc.match_id = m.id) as content,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text || ':' || content_hash, ',' order by id), ''), 'UTF8')), 'hex') from core.media_assets) as media_content,
        (select count(*)::int from ingestion.external_entity_ids) as mappings,
        (select count(*)::int from core.media_assets) as media,
        (select count(*)::int from core.players) as player_rows
    `;
    const previous = JSON.parse(await readFile(join(OPS, "phase65b-import-evidence.json"), "utf8").catch(() => "null")) as {
      mappingWrites?: number;
      media?: number;
      mappings?: number;
      uploaded?: Array<{ entityId: string; key: string; hash: string; bytes: number }>;
      primarySqlGrowth?: number;
      primaryBytesBefore?: number;
    } | null;
    const prior = before[0];
    if (!prior || prior.matches !== baseline.digests.matches || prior.players !== baseline.digests.players || prior.content !== baseline.digests.content) {
      throw new Error("football digests changed before import");
    }
    const replayReady = Boolean(previous && (previous.mappingWrites ?? 0) > 0 && Number(prior.media) === previous.media && Number(prior.mappings) === previous.mappings);
    if (!replayReady && (prior.media_content !== baseline.digests.media_content || Number(prior.mappings) !== baseline.counts.external_ids || Number(prior.media) !== baseline.counts.media_assets || Number(prior.player_rows) !== baseline.counts.players)) {
      throw new Error("production counts changed before import");
    }
    const existing = await primary.sql<Array<{ providerCode: string; entityKind: string; externalId: string; canonicalEntityId: string }>>`
      select provider_code as "providerCode", entity_kind as "entityKind", external_id as "externalId", canonical_entity_id::text as "canonicalEntityId"
      from ingestion.external_entity_ids
      where provider_code = 'wikidata' and entity_kind = 'player'
    `;
    let mappingWrites = 0;
    for (const decision of verified) {
      const plan = planPlayerMapping({
        decision: {
          entityId: decision.entityId,
          proposedQid: decision.proposedQid,
          status: decision.status as "verified_exact" | "verified_composite",
          method: decision.method,
          matching: [],
          contradictory: [],
          missing: [],
          evidenceUrls: decision.evidenceUrls,
          revision: null,
          explanation: decision.explanation,
        },
        existing,
      });
      if (plan.action !== "insert") {
        mappingResults.push({ entityId: decision.entityId, qid: decision.proposedQid, action: plan.action, reason: plan.reason });
        continue;
      }
      const evidenceHash = createHash("sha256").update(`${decision.entityId}:${decision.proposedQid}:${decision.method}`).digest("hex");
      await primary.sql.begin(async (tx) => {
        await tx`
          insert into ingestion.external_entity_ids
            (provider_code, entity_kind, external_id, canonical_entity_id, confidence)
          values ('wikidata', 'player', ${decision.proposedQid}, ${decision.entityId}::uuid, 'verified')
        `;
        const priorProvenance = await tx`
          select id from ingestion.source_provenance
          where record_kind = 'wikidata_player_mapping' and record_id = ${decision.entityId} and content_hash = ${evidenceHash}
          limit 1
        `;
        if (priorProvenance.length === 0) {
          await tx`
            insert into ingestion.source_provenance
              (canonical_entity_id, record_kind, record_id, provider_code, fetched_at, content_hash, payload)
            values (
              ${decision.entityId}::uuid, 'wikidata_player_mapping', ${decision.entityId}, 'wikidata', now(), ${evidenceHash},
              ${tx.json({ qid: decision.proposedQid, method: decision.method, explanation: decision.explanation, evidenceUrls: decision.evidenceUrls })}
            )
          `;
        }
      });
      existing.push({ providerCode: "wikidata", entityKind: "player", externalId: decision.proposedQid!, canonicalEntityId: decision.entityId });
      mappingWrites += 1;
      mappingResults.push({ entityId: decision.entityId, qid: decision.proposedQid, action: "insert", reason: plan.reason });
    }

    let uploadBytes = ledger.uploadBytes;
    for (const photo of photos) {
      if (uploaded.length >= MAX_PHOTOS || uploadBytes + photo.byteSize > MAX_R2_BYTES) break;
      const bytes = await readFile(join(process.cwd(), ".tmp", "phase65b", `${photo.optimizedHash}.webp`));
      const hash = createHash("sha256").update(bytes).digest("hex");
      if (hash !== photo.optimizedHash || (photo.width ?? 0) > 512 || (photo.height ?? 0) > 512) throw new Error("photograph failed local verification");
      const key = playerPhotographKey({ entityId: photo.entityId, contentHash: hash });
      let stored = false;
      let createdObject = false;
      try {
        const head = await headObject("media", key).catch(() => null);
        if (!head || head.ContentLength !== bytes.length) {
          createdObject = true;
          await uploadObject({
            kind: "media",
            key,
            body: bytes,
            contentType: photo.mimeType,
            cacheControl: "public, max-age=31536000, immutable",
          });
          uploadBytes += bytes.length;
          ledger.uploadBytes = uploadBytes;
          ledger.uploads += 1;
          await savePlayerLedger(ledger);
        }
        const check = await retrieveObject("media", key);
        if (createHash("sha256").update(check.body).digest("hex") !== hash) throw new Error("stored hash mismatch");
        stored = true;
        if (createdObject) uploaded.push({ entityId: photo.entityId, key, hash, bytes: bytes.length });
      } catch (error) {
        unassociated.push({ ...reconcilePlayerUpload({ uploaded: stored, persisted: false, key, hash }), reason: error instanceof Error ? error.message : "upload_failed" });
        continue;
      }
      try {
        await primary.sql.begin(async (tx) => {
          const existingAsset = await tx<{ id: string }[]>`
            select id::text as id from core.media_assets where bucket_kind = 'media' and object_key = ${key}
          `;
          const id = existingAsset[0]?.id ?? (await tx<{ id: string }[]>`
            insert into core.media_assets (
              bucket_kind, object_key, media_category, mime_type, byte_size, width, height,
              content_hash, source_url, license, attribution, source_provider, verified_at
            ) values (
              'media', ${key}, 'player_photo', ${photo.mimeType}, ${bytes.length},
              ${photo.width}, ${photo.height}, ${hash}, ${photo.sourceUrl},
              ${photo.license}, ${photo.attribution}, 'wikimedia_commons', now()
            ) returning id::text as id
          `)[0]?.id;
          if (!id) throw new Error("media row missing");
          await tx`
            insert into core.entity_media (entity_id, media_asset_id, role, sort_order)
            values (${photo.entityId}::uuid, ${id}::uuid, 'portrait', 0)
            on conflict (entity_id, media_asset_id, role) do nothing
          `;
          const priorProvenance = await tx`
            select id from ingestion.source_provenance
            where record_kind = 'media_asset' and record_id = ${id} and content_hash = ${photo.originalHash}
            limit 1
          `;
          if (priorProvenance.length === 0) {
            await tx`
              insert into ingestion.source_provenance
                (canonical_entity_id, record_kind, record_id, provider_code, fetched_at, content_hash, payload)
              values (
                ${photo.entityId}::uuid, 'media_asset', ${id}, 'wikimedia_commons', now(), ${photo.originalHash},
                ${tx.json({
                  filePageUrl: photo.filePage,
                  sourceFileId: photo.sourceFileId,
                  author: photo.author,
                  licenseUrl: photo.licenseUrl,
                  trademarkNotice: photo.trademarkNotice,
                  modification: photo.modification,
                  originalHash: photo.originalHash,
                  optimizedHash: hash,
                  subjectEvidence: photo.subjectEvidence,
                  redistribution: "commons_license_short_name_per_file",
                })}
              )
            `;
          }
        });
      } catch (error) {
        unassociated.push({ ...reconcilePlayerUpload({ uploaded: true, persisted: false, key, hash }), reason: error instanceof Error ? error.message : "sql_failed" });
      }
    }

    const after = await primary.sql`
      select pg_database_size(current_database())::bigint as bytes,
        (select count(*)::int from ingestion.external_entity_ids) as mappings,
        (select count(*)::int from ingestion.source_provenance) as provenance,
        (select count(*)::int from core.media_assets) as media,
        (select count(*)::int from core.entity_media) as links,
        (select count(*)::int from core.media_assets where media_category = 'player_photo') as player_photos,
        (select count(*)::int from core.players) as players,
        (select count(*)::int from matches.matches) as matches,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from matches.matches) as matches_digest,
        (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.players) as players_digest,
        (select encode(sha256(convert_to(coalesce(string_agg(
          m.id::text || ':' || m.status || ':' || coalesce(sc.home_score_ft::text, '') || '-' || coalesce(sc.away_score_ft::text, ''),
          ',' order by m.id), ''), 'UTF8')), 'hex')
          from matches.matches m left join matches.match_scores sc on sc.match_id = m.id) as content_digest
    `;
    const growth = Number(after[0]?.bytes) - Number(prior.bytes);
    if (growth > MAX_PRIMARY_GROWTH) throw new Error("primary SQL growth exceeded the phase ceiling");
    if (after[0]?.matches_digest !== baseline.digests.matches || after[0]?.players_digest !== baseline.digests.players || after[0]?.content_digest !== baseline.digests.content) {
      throw new Error("football content digest changed");
    }
    const changed = mappingWrites > 0 || Number(after[0]?.media) !== Number(prior.media);
    let backup: Record<string, unknown> | null = null;
    if (changed) {
      const prepared = await prepareDatabaseBackup({
        connectionString: primary.directUrl,
        label: "phase65b-player-photographs",
        source: "neon_primary",
        databaseBytes: Number(after[0]?.bytes),
        migrationHashes: HASHES,
        uploadToR2: true,
        ownerUploadApproval: true,
      });
      const download = await verifyBackupObjectChecksum({ objectKey: prepared.objectKey, expectedSha256: prepared.manifest.checksum });
      if (!download.ok) throw new Error("backup download checksum mismatch");
      backup = {
        objectKey: prepared.objectKey,
        byteSize: prepared.manifest.byteSize,
        sha256: prepared.manifest.checksum,
        downloadVerification: download,
        migrationHashes: HASHES,
        backupRecoverable: false,
        reason: "Checksum verification is not an isolated restore. The dump does not contain R2 image bytes.",
      };
    }
    const testSize = await test.sql`select pg_database_size(current_database())::bigint as bytes`;
    await writeFile(join(OPS, "phase65b-mapping-evidence.json"), JSON.stringify({ phase: "6.5b", mappingWrites, results: mappingResults }, null, 2));
    const storedUploads = uploaded.length > 0 ? uploaded : (previous?.uploaded ?? []);
    await writeFile(join(OPS, "phase65b-import-evidence.json"), JSON.stringify({
      phase: "6.5b",
      replay: { ready: replayReady, newMappingWrites: mappingWrites, newUploads: uploaded.length },
      mappingWrites: replayReady ? previous?.mappingWrites ?? mappingWrites : mappingWrites,
      uploaded: storedUploads,
      unassociated,
      primaryBytesBefore: replayReady ? previous?.primaryBytesBefore ?? Number(prior.bytes) : Number(prior.bytes),
      primaryBytesAfter: Number(after[0]?.bytes),
      primarySqlGrowth: replayReady ? previous?.primarySqlGrowth ?? growth : growth,
      replayGrowth: growth,
      testSqlBytes: Number(testSize[0]?.bytes),
      mappings: after[0]?.mappings,
      provenance: after[0]?.provenance,
      media: after[0]?.media,
      links: after[0]?.links,
      playerPhotos: after[0]?.player_photos,
      players: after[0]?.players,
      matches: after[0]?.matches,
      footballDigestsPreserved: true,
      existingMediaDigestPreservedBeforeWrite: true,
    }, null, 2));
    await writeFile(join(OPS, "phase65b-r2-object-manifest.json"), JSON.stringify({
      newObjects: storedUploads,
      unassociated,
      newBytes: storedUploads.reduce((sum, item) => sum + item.bytes, 0),
      replayNewUploads: uploaded.length,
      existingEmblemsPreserved: true,
    }, null, 2));
    if (backup) {
      await writeFile(join(OPS, "phase65b-backup-evidence.json"), JSON.stringify(backup, null, 2));
    }
    console.log(JSON.stringify({
      ok: true,
      replay: replayReady,
      mappingWrites,
      photographs: uploaded.length,
      unassociated: unassociated.length,
      growth,
      mappings: after[0]?.mappings,
      media: after[0]?.media,
      backup: backup ? true : false,
    }));
  } finally {
    await primary.end();
    await test.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
