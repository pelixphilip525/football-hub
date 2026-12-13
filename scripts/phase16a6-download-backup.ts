import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadLocalEnv } from "../src/lib/env/load-local";
import { downloadBackupObject } from "../src/lib/storage/backup-upload";

loadLocalEnv();

const OBJECT_KEY = "postgres/2026-12-12/phase16a6-post-repair.dump";
const SHA256 = "6a767b85bb75b8a3cf12bc34f529e861b0801e840fd386be242b9823387987d9";
const BYTES = 8423504;

async function main() {
  const destDir = join(process.cwd(), ".restore");
  const dest = join(destDir, "phase16a6-post-repair.dump");
  await mkdir(destDir, { recursive: true });
  try {
    const existing = await readFile(dest);
    const existingSha = createHash("sha256").update(existing).digest("hex");
    if (existing.byteLength === BYTES && existingSha === SHA256) {
      console.log(JSON.stringify({ ok: true, bytes: existing.byteLength, sha256: existingSha, downloaded: false, databaseCreated: false }));
      return;
    }
  } catch {
    // A missing local copy is downloaded below.
  }
  const object = await downloadBackupObject(OBJECT_KEY);
  const sha256 = createHash("sha256").update(object.body).digest("hex");
  if (object.body.byteLength !== BYTES || sha256 !== SHA256) {
    console.log(JSON.stringify({ ok: false, reason: "checksum-mismatch", bytes: object.body.byteLength, sha256 }));
    process.exit(1);
  }
  await writeFile(dest, object.body);
  console.log(JSON.stringify({ ok: true, bytes: object.body.byteLength, sha256, downloaded: true, databaseCreated: false }));
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "download failed";
  console.log(JSON.stringify({ ok: false, reason: message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]") }));
  process.exit(1);
});
