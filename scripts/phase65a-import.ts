/**
 * Production import of verified national-team emblems only.
 * Country-flag files are excluded. No club or competition assets are imported.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { parseEndpointIdentity } from "../src/lib/db/test-branch";
import { brandingObjectKey } from "../src/lib/media/keys";
import { uploadObject } from "../src/lib/storage/upload";
import { headObject } from "../src/lib/storage/retrieve";
import { assertPhase65aApprovals } from "./phase65a/approvals";
import { loadLedger, saveLedger } from "./phase65a/ledger";
import { MAX_PRIMARY_SQL } from "./phase65a/scope";
import { reserveUpload } from "../src/lib/media/budget";

const OPS = join(process.cwd(), "docs", "ops");

type Candidate = {
  entityId: string;
  entityKind: "national_team";
  slug: string;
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
  extension: "webp" | "png" | "jpeg";
  width: number | null;
  height: number | null;
  byteSize: number;
};

function isCountryFlag(fileName: string) {
  return /flag of /i.test(fileName);
}

async function main() {
  assertPhase65aApprovals();
  const primaryHost = parseEndpointIdentity(process.env.DATABASE_DIRECT_URL!).hostFingerprint;
  if (!primaryHost.includes("blue-frog") || primaryHost.includes("dark-tooth")) throw new Error("unexpected primary");
  const inventory = JSON.parse(await readFile(join(OPS, "phase65a-candidate-inventory.json"), "utf8")) as { candidates: Candidate[] };
  const flags = inventory.candidates.filter((item) => isCountryFlag(item.sourceFileId));
  const selected = inventory.candidates.filter((item) => item.entityKind === "national_team" && !isCountryFlag(item.sourceFileId));
  const { primary } = openPrimaryAndTestTargets();
  const ledger = await loadLedger();
  let current = ledger;
  const uploaded: Array<Record<string, unknown>> = [];
  const unassociated: Array<Record<string, unknown>> = [];
  const linked: string[] = [];
  try {
    const before = await primary.sql`select pg_database_size(current_database())::bigint as bytes, count(*)::int as media_rows from core.media_assets`;
    const beforeBytes = Number(before[0]?.bytes);
    for (const candidate of selected) {
      const key = brandingObjectKey({
        entityKind: "national_team",
        entityId: candidate.entityId,
        contentHash: candidate.optimizedHash,
        extension: candidate.extension,
      });
      const bytes = await readFile(join(process.cwd(), ".tmp", "phase65a", `${candidate.optimizedHash}.${candidate.extension}`));
      const hash = createHash("sha256").update(bytes).digest("hex");
      if (hash !== candidate.optimizedHash) throw new Error(`hash mismatch for ${candidate.slug}`);
      let head: { ContentLength?: number } | null = null;
      try {
        head = await headObject("media", key);
      } catch {
        head = null;
      }
      if (!head || head.ContentLength !== bytes.length) {
        current = { ...current, ...reserveUpload(current, bytes.length), entries: current.entries };
        await uploadObject({
          kind: "media",
          key,
          body: bytes,
          contentType: candidate.mimeType,
          cacheControl: "public, max-age=31536000, immutable",
        });
        head = await headObject("media", key);
        if (head.ContentLength !== bytes.length) throw new Error(`upload verification failed for ${candidate.slug}`);
        current.entries.push({ at: new Date().toISOString(), source: "r2-upload", ok: true, note: candidate.slug });
        await saveLedger(current);
        uploaded.push({ slug: candidate.slug, key, bytes: bytes.length, hash });
      }
      try {
        const assetId = await primary.sql.begin(async (tx) => {
          const existing = await tx<{ id: string }[]>`
            select id::text as id from core.media_assets where bucket_kind = 'media' and object_key = ${key}
          `;
          const id = existing[0]?.id ?? (await tx<{ id: string }[]>`
            insert into core.media_assets (
              bucket_kind, object_key, media_category, mime_type, byte_size, width, height,
              content_hash, source_url, license, attribution, source_provider, verified_at
            ) values (
              'media', ${key}, 'national_emblem', ${candidate.mimeType}, ${bytes.length},
              ${candidate.width}, ${candidate.height}, ${candidate.optimizedHash}, ${candidate.sourceUrl},
              ${candidate.license}, ${candidate.attribution}, 'wikimedia_commons', now()
            )
            returning id::text as id
          `)[0]?.id;
          if (!id) throw new Error("media row missing");
          await tx`
            insert into core.entity_media (entity_id, media_asset_id, role, sort_order)
            values (${candidate.entityId}::uuid, ${id}::uuid, 'emblem', 0)
            on conflict (entity_id, media_asset_id, role) do nothing
          `;
          const prior = await tx`
            select id from ingestion.source_provenance
            where record_kind = 'media_asset' and record_id = ${id} and content_hash = ${candidate.originalHash}
            limit 1
          `;
          if (prior.length === 0) {
            await tx`
              insert into ingestion.source_provenance (
                canonical_entity_id, record_kind, record_id, provider_code, fetched_at, content_hash, payload
              ) values (
                ${candidate.entityId}::uuid, 'media_asset', ${id}, 'wikimedia_commons', now(), ${candidate.originalHash},
                ${tx.json({
                  filePageUrl: candidate.filePage,
                  sourceFileId: candidate.sourceFileId,
                  author: candidate.author,
                  licenseUrl: candidate.licenseUrl,
                  trademarkNotice: candidate.trademarkNotice,
                  modification: candidate.modification,
                  originalHash: candidate.originalHash,
                  optimizedHash: candidate.optimizedHash,
                  redistribution: "commons_license_short_name_per_file",
                })}
              )
            `;
          }
          return id;
        });
        linked.push(assetId);
      } catch (error) {
        unassociated.push({
          slug: candidate.slug,
          key,
          hash,
          reason: error instanceof Error ? error.message : "sql_failed",
        });
      }
    }
    const after = await primary.sql`
      select pg_database_size(current_database())::bigint as bytes,
        (select count(*)::int from core.media_assets) as media_rows,
        (select count(*)::int from core.entity_media) as links,
        (select count(*)::int from matches.matches) as matches,
        (select count(*)::int from ingestion.source_provenance) as provenance
    `;
    const growth = Number(after[0]?.bytes) - beforeBytes;
    if (growth > MAX_PRIMARY_SQL) throw new Error("primary SQL growth exceeded the phase ceiling");
    const previous = JSON.parse(await readFile(join(OPS, "phase65a-import-evidence.json"), "utf8").catch(() => "null")) as {
      uploaded?: Array<Record<string, unknown>>;
      primaryBytesBefore?: number;
      primarySqlGrowth?: number;
    } | null;
    const replay = uploaded.length === 0 && (previous?.uploaded?.length ?? 0) > 0;
    const manifest = {
      uploaded: replay ? previous?.uploaded : uploaded,
      linked: linked.length,
      unassociated,
      excludedFlags: flags.map((item) => ({ slug: item.slug, file: item.sourceFileId, reason: "country_flag_not_an_emblem" })),
      primaryBytesBefore: replay ? previous?.primaryBytesBefore : beforeBytes,
      primaryBytesAfter: Number(after[0]?.bytes),
      primarySqlGrowth: replay ? previous?.primarySqlGrowth : growth,
      mediaRows: after[0]?.media_rows,
      links: after[0]?.links,
      matches: after[0]?.matches,
      provenance: after[0]?.provenance,
      replay: {
        newUploads: uploaded.length,
        associationsTouched: linked.length,
        provenance: after[0]?.provenance,
      },
    };
    await writeFile(join(OPS, "phase65a-import-evidence.json"), JSON.stringify(manifest, null, 2));
    await writeFile(join(OPS, "phase65a-r2-object-manifest.json"), JSON.stringify({ objects: uploaded, unassociated }, null, 2));
    console.log(JSON.stringify({
      ok: unassociated.length === 0,
      uploaded: uploaded.length,
      linked: linked.length,
      excludedFlags: flags.length,
      growth,
      matches: after[0]?.matches,
    }));
  } finally {
    await primary.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
