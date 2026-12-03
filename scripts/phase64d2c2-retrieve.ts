/**
 * Pin openfootball/copa-america, read that revision's LICENSE, and retrieve 2024 only.
 * The valid retained 2021 file is hashed locally and is not downloaded again.
 */
import { loadLocalEnv } from "../src/lib/env/load-local";
loadLocalEnv();

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { assertAllPhase64d2c2Approvals } from "./phase64d2c2/approvals";
import { MAX_DISCOVERY, MAX_EXTERNAL, MAX_RETRIEVAL, RETAINED_2021 } from "./phase64d2c2/scope";

const HEADERS = { "User-Agent": "football-hub-phase64d2c2", Accept: "application/vnd.github+json" };
const OPS = join(process.cwd(), "docs", "ops");

type Failure = { url: string; status: number; kind: "discovery" | "retrieval" };

async function main() {
  assertAllPhase64d2c2Approvals();
  let discovery = 0;
  let retrieval = 0;
  const retries = 0;
  const failures: Failure[] = [];
  const bump = (kind: "discovery" | "retrieval") => {
    if (kind === "discovery") discovery += 1;
    else retrieval += 1;
    if (discovery > MAX_DISCOVERY || retrieval > MAX_RETRIEVAL || discovery + retrieval > MAX_EXTERNAL) {
      throw new Error("external request ceiling reached");
    }
  };
  const get = async (url: string, kind: "discovery" | "retrieval") => {
    bump(kind);
    const response = await fetch(url, { headers: HEADERS });
    if (!response.ok) failures.push({ url, status: response.status, kind });
    return response;
  };

  let revision: string | null = null;
  for (const ref of ["master", "main"]) {
    const response = await get(`https://api.github.com/repos/openfootball/copa-america/commits/${ref}`, "discovery");
    if (!response.ok) continue;
    const body = await response.json() as { sha?: string };
    revision = body.sha ?? null;
    break;
  }

  let license: {
    path: string | null;
    sha256: string | null;
    byteSize: number | null;
    permitsUse: boolean;
    commercialUse: string;
    redistribution: string;
    attribution: string;
    excerpt: string | null;
  } = {
    path: null,
    sha256: null,
    byteSize: null,
    permitsUse: false,
    commercialUse: "unverified",
    redistribution: "unverified",
    attribution: "unverified",
    excerpt: null,
  };
  if (revision) {
    for (const path of ["LICENSE", "LICENSE.md", "LICENSE.txt", "COPYING"]) {
      const response = await get(
        `https://api.github.com/repos/openfootball/copa-america/contents/${path}?ref=${revision}`,
        "discovery",
      );
      if (!response.ok) continue;
      const payload = await response.json() as { content?: string; encoding?: string };
      if (payload.encoding !== "base64" || !payload.content) continue;
      const text = Buffer.from(payload.content, "base64").toString("utf8");
      const normalized = text.toLowerCase();
      const cc0 = normalized.includes("cc0") || normalized.includes("public domain") || normalized.includes("creative commons zero");
      license = {
        path,
        sha256: createHash("sha256").update(text).digest("hex"),
        byteSize: Buffer.byteLength(text),
        permitsUse: cc0,
        commercialUse: cc0 ? "waived by the CC0 dedication in this revision's license file" : "not established from this file",
        redistribution: cc0 ? "waived by the CC0 dedication in this revision's license file" : "not established from this file",
        attribution: cc0 ? "CC0 waives attribution. The source repository and revision are still recorded." : "not established from this file",
        excerpt: text.slice(0, 280).replace(/\s+/g, " ").trim(),
      };
      break;
    }
  }

  const retainedBody = await readFile(join(process.cwd(), RETAINED_2021.relativePath));
  const retainedSha = createHash("sha256").update(retainedBody).digest("hex");
  const retainedMatches = retainedSha === RETAINED_2021.sha256;

  let retrieved2024: Record<string, unknown> | null = null;
  if (revision && license.permitsUse) {
    const url = `https://raw.githubusercontent.com/openfootball/copa-america/${revision}/2024--usa/copa.txt`;
    const response = await get(url, "retrieval");
    if (response.ok) {
      const body = Buffer.from(await response.arrayBuffer());
      const target = join(process.cwd(), ".tmp", "phase64d2c2", "copa-america-2024--usa_copa.txt");
      await mkdir(join(target, ".."), { recursive: true });
      await writeFile(target, body);
      retrieved2024 = {
        url,
        revision,
        sourcePath: "2024--usa/copa.txt",
        privateCache: ".tmp/phase64d2c2/copa-america-2024--usa_copa.txt",
        retrievedAt: new Date().toISOString(),
        sha256: createHash("sha256").update(body).digest("hex"),
        byteSize: body.byteLength,
      };
    }
  }

  const inventory = {
    phase: "6.4d.2c.2",
    at: new Date().toISOString(),
    repository: "openfootball/copa-america",
    revision,
    revisionStrategy: "GitHub commits API, then raw content at that commit. The moving master URL is not the stored revision.",
    license,
    worldCupLicenseReused: false,
    euroLicenseReused: false,
    requests: {
      discovery,
      retrieval,
      failed: failures.length,
      retries,
      quotaBlocked: 0,
      total: discovery + retrieval,
      remaining: MAX_EXTERNAL - discovery - retrieval,
    },
    failures,
    retained2021: {
      sourcePath: RETAINED_2021.sourcePath,
      privateCache: RETAINED_2021.relativePath,
      sha256: retainedSha,
      matchesPreviousEvidence: retainedMatches,
      redownloaded: false,
    },
    retrieved2024,
    excluded: ["2016", "2019", "qualification", "friendlies", "nations-league", "youth", "women"],
    productionImport: false,
  };
  await mkdir(OPS, { recursive: true });
  await writeFile(join(OPS, "phase64d2c2-dataset-inventory.json"), JSON.stringify(inventory, null, 2));
  console.log(JSON.stringify({
    ok: Boolean(revision && license.permitsUse && retainedMatches && retrieved2024),
    revision,
    licensePermitsUse: license.permitsUse,
    retainedMatches,
    retrieved2024: Boolean(retrieved2024),
    requests: inventory.requests,
    failures,
  }));
  if (!revision || !license.permitsUse || !retainedMatches || !retrieved2024) process.exit(2);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
