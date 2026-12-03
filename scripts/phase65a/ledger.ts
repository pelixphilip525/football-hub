import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { emptyLedger, type MediaLedger } from "../../src/lib/media/budget";

const FILE = join(process.cwd(), "docs", "ops", "phase65a-request-ledger.json");

export type PersistedLedger = MediaLedger & { entries: Array<{ at: string; source: string; ok: boolean; note: string }> };

export async function loadLedger(): Promise<PersistedLedger> {
  try {
    const parsed = JSON.parse(await readFile(FILE, "utf8")) as PersistedLedger;
    return {
      requests: parsed.requests ?? 0,
      failed: parsed.failed ?? 0,
      retries: parsed.retries ?? 0,
      uploads: parsed.uploads ?? 0,
      uploadBytes: parsed.uploadBytes ?? 0,
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
    };
  } catch {
    return { ...emptyLedger(), entries: [] };
  }
}

export async function saveLedger(ledger: PersistedLedger) {
  await writeFile(FILE, JSON.stringify(ledger, null, 2));
}
