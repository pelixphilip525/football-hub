/**
 * Post-import integrity, object checksums, and a private database backup.
 * Does not create a restore database. backupRecoverable stays false.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openPrimaryAndTestTargets } from "../src/lib/db/target-client";
import { prepareDatabaseBackup, verifyBackupObjectChecksum } from "../src/lib/ingestion/backup-ops";
import { retrieveObject } from "../src/lib/storage/retrieve";
import { assertPhase65aApprovals } from "./phase65a/approvals";

const OPS = join(process.cwd(), "docs", "ops");
const HASHES = [
  "dcce4b48a36d75989077732cb21984a82268144cffe37e8f06587a6df02a73be",
  "4615bb8c052e6bccf0bdb393776d94915b995851bb3e99c2fecdee0097441aeb",
];

async function main() {
  assertPhase65aApprovals();
  const baseline = JSON.parse(await readFile(join(OPS, "phase65a-infrastructure-evidence.json"), "utf8")) as {
    digests: { matches: string; clubs: string; players: string; content: string };
    counts: { matches: number; clubs: number; national_teams: number; players: number; coaches: number; stadiums: number; competition_seasons: number; participants: number };
  };
  const imported = JSON.parse(await readFile(join(OPS, "phase65a-import-evidence.json"), "utf8")) as {
    uploaded: Array<{ key: string; hash: string; bytes: number; slug: string }>;
    replay?: { newUploads: number };
  };
  const { primary, test } = openPrimaryAndTestTargets();
  try {
    const row = await primary.sql.begin("READ ONLY", async (tx) => {
      const counts = await tx`
        select
          (select count(*)::int from matches.matches) as matches,
          (select count(*)::int from matches.match_scores where home_score_ft is not null and away_score_ft is not null) as scored,
          (select count(*)::int from core.teams where team_kind = 'club') as clubs,
          (select count(*)::int from core.teams where team_kind = 'national') as national_teams,
          (select count(*)::int from core.players) as players,
          (select count(*)::int from core.coaches) as coaches,
          (select count(*)::int from core.stadiums) as stadiums,
          (select count(*)::int from core.competition_seasons) as competition_seasons,
          (select count(*)::int from core.competition_participants) as participants,
          (select count(*)::int from information_schema.tables
            where table_schema in ('app','core','matches','statistics','history','ingestion','system')
              and table_type = 'BASE TABLE') as application_tables,
          (select count(*)::int from core.media_assets) as media_assets,
          (select count(*)::int from core.entity_media) as entity_media,
          (select count(*)::int from ingestion.source_provenance) as provenance,
          (select pg_database_size(current_database())::bigint) as database_bytes
      `;
      const digests = await tx`
        select
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from matches.matches) as matches,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.teams where team_kind = 'club') as clubs,
          (select encode(sha256(convert_to(coalesce(string_agg(id::text, ',' order by id), ''), 'UTF8')), 'hex') from core.players) as players,
          (select encode(sha256(convert_to(coalesce(string_agg(
            m.id::text || ':' || m.status || ':' || coalesce(sc.home_score_ft::text, '') || '-' || coalesce(sc.away_score_ft::text, ''),
            ',' order by m.id), ''), 'UTF8')), 'hex')
            from matches.matches m left join matches.match_scores sc on sc.match_id = m.id) as content
      `;
      return { counts: counts[0], digests: digests[0] };
    });
    const digests = row.digests as { matches: string; clubs: string; players: string; content: string };
    if (digests.matches !== baseline.digests.matches || digests.clubs !== baseline.digests.clubs || digests.players !== baseline.digests.players || digests.content !== baseline.digests.content) {
      throw new Error("football digest changed");
    }
    const objects = [];
    for (const item of imported.uploaded) {
      const object = await retrieveObject("media", item.key);
      const hash = createHash("sha256").update(object.body).digest("hex");
      objects.push({ key: item.key, slug: item.slug, bytes: object.body.length, hash, matches: hash === item.hash });
      if (hash !== item.hash) throw new Error(`object hash mismatch for ${item.slug}`);
    }
    const testSize = await test.sql`select pg_database_size(current_database())::bigint as bytes`;
    const prepared = await prepareDatabaseBackup({
      connectionString: primary.directUrl,
      label: "phase65a-football-branding",
      source: "neon_primary",
      databaseBytes: Number((row.counts as { database_bytes: string }).database_bytes),
      migrationHashes: HASHES,
      uploadToR2: true,
      ownerUploadApproval: true,
    });
    const download = await verifyBackupObjectChecksum({
      objectKey: prepared.objectKey,
      expectedSha256: prepared.manifest.checksum,
    });
    if (!download.ok) throw new Error("backup download checksum mismatch");
    const counts = row.counts as Record<string, number | string>;
    await writeFile(join(OPS, "phase65a-backup-evidence.json"), JSON.stringify({
      objectKey: prepared.objectKey,
      byteSize: prepared.manifest.byteSize,
      sha256: prepared.manifest.checksum,
      downloadVerification: download,
      migrationHashes: HASHES,
      counts,
      mediaObjectsVerified: objects.length,
      backupRecoverable: false,
      reason: "Checksum verification is not an isolated restore. The dump does not contain the R2 image bytes. The previous Copa América restore remains the latest verified recovery.",
      previousVerifiedRestore: "football_hub_phase64d2c2_copa_america_restore",
    }, null, 2));
    await writeFile(join(OPS, "phase65a-r2-object-manifest.json"), JSON.stringify({
      objects,
      unassociated: [],
      allHashesMatch: objects.every((item) => item.matches),
    }, null, 2));
    console.log(JSON.stringify({
      ok: true,
      matches: counts.matches,
      mediaAssets: counts.media_assets,
      provenance: counts.provenance,
      objectChecks: objects.length,
      testBytes: Number(testSize[0]?.bytes),
      backup: prepared.objectKey,
      sha256: prepared.manifest.checksum,
      bytes: prepared.manifest.byteSize,
      recoverable: false,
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
