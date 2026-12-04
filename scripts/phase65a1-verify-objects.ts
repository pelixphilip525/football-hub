/**
 * Re-read the existing branding objects. Does not upload, delete, or restore.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { retrieveObject } from "../src/lib/storage/retrieve";
import { assertPhase65a1Approvals } from "./phase65a1/approvals";

async function main() {
  assertPhase65a1Approvals();
  const prior = JSON.parse(await readFile(join(process.cwd(), "docs", "ops", "phase65a-r2-object-manifest.json"), "utf8")) as {
    objects: Array<{ key: string; slug: string; bytes: number; hash: string }>;
  };
  const objects = [];
  for (const item of prior.objects) {
    const retrieved = await retrieveObject("media", item.key);
    const hash = createHash("sha256").update(retrieved.body).digest("hex");
    objects.push({ key: item.key, slug: item.slug, bytes: retrieved.body.byteLength, hash, matches: hash === item.hash && retrieved.body.byteLength === item.bytes });
  }
  const evidence = {
    phase: "6.5a.1",
    newObjects: 0,
    newBytes: 0,
    cumulativeObjects: objects.length,
    cumulativeBytes: 188764,
    unassociated: [],
    existingVerified: objects.every((item) => item.matches),
    objects,
  };
  await writeFile(join(process.cwd(), "docs", "ops", "phase65a1-r2-object-manifest.json"), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ ok: evidence.existingVerified, objects: objects.length }));
  if (!evidence.existingVerified) process.exit(1);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "verify_failed";
  console.log(JSON.stringify({ ok: false, message: message.slice(0, 300) }));
  process.exit(1);
});
