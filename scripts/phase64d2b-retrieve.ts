/**
 * Retrieve only the three missing CC0 files and pin repository revisions.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { assertAllPhase64d2bApprovals } from "./phase64d2b/approvals";
import { EDITIONS } from "./phase64d2b/editions";
import { LICENSE, MAX_EXTERNAL } from "./phase64d2b/scope";

const HEADERS = { "User-Agent": "football-hub-phase64d2b", Accept: "application/vnd.github+json" };

async function main() {
  assertAllPhase64d2bApprovals();
  let requests = 0;
  const failures: Array<{ url: string; status: number }> = [];
  const bump = () => {
    requests += 1;
    if (requests > MAX_EXTERNAL) throw new Error("external request ceiling reached");
  };
  const revisions: Record<string, string | null> = {};
  for (const repo of ["worldcup", "euro"]) {
    const url = `https://api.github.com/repos/openfootball/${repo}/commits/master`;
    bump();
    const response = await fetch(url, { headers: HEADERS });
    if (!response.ok) {
      failures.push({ url, status: response.status });
      revisions[repo] = null;
      continue;
    }
    const body = await response.json() as { sha?: string };
    revisions[repo] = body.sha ?? null;
  }
  const missing = EDITIONS.flatMap((edition) => edition.files).filter((file) => file.relativePath.includes("phase64d2b"));
  const retrieved = [];
  for (const file of missing) {
    bump();
    const response = await fetch(file.url, { headers: HEADERS });
    if (!response.ok) {
      failures.push({ url: file.url, status: response.status });
      continue;
    }
    const body = Buffer.from(await response.arrayBuffer());
    const target = join(process.cwd(), file.relativePath);
    await mkdir(join(target, ".."), { recursive: true });
    await writeFile(target, body);
    retrieved.push({
      url: file.url,
      path: file.relativePath,
      retrievedAt: new Date().toISOString(),
      sha256: createHash("sha256").update(body).digest("hex"),
      byteSize: body.byteLength,
      license: LICENSE,
      revision: file.url.includes("/worldcup/") ? revisions.worldcup : revisions.euro,
    });
  }
  const inventory = {
    phase: "6.4d.2b",
    at: new Date().toISOString(),
    license: "CC0-1.0 applies to openfootball/worldcup and openfootball/euro. The football.json license was not reused.",
    revisions,
    requests,
    failures,
    retries: 0,
    quotaBlocked: 0,
    remaining: MAX_EXTERNAL - requests,
    retrieved,
    cachedWithoutRedownload: EDITIONS.flatMap((edition) => edition.files)
      .filter((file) => !file.relativePath.includes("phase64d2b"))
      .map((file) => file.relativePath),
    productionImport: false,
  };
  await mkdir(join(process.cwd(), "docs", "ops"), { recursive: true });
  await writeFile(join(process.cwd(), "docs", "ops", "phase64d2b-dataset-inventory.json"), JSON.stringify(inventory, null, 2));
  console.log(JSON.stringify({ ok: failures.length === 0 && retrieved.length === missing.length, requests, failures, retrieved: retrieved.length }));
  if (failures.length > 0 || retrieved.length !== missing.length) process.exit(2);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
