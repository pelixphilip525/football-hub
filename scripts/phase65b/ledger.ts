import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const FILE = join(process.cwd(), "docs", "ops", "phase65b-request-ledger.json");

export type PlayerLedger = {
  requests: number;
  failed: number;
  retries: number;
  uploads: number;
  uploadBytes: number;
  entries: Array<{ at: string; source: string; ok: boolean; note: string }>;
};

export async function loadPlayerLedger(): Promise<PlayerLedger> {
  try {
    const parsed = JSON.parse(await readFile(FILE, "utf8")) as PlayerLedger;
    return {
      requests: parsed.requests ?? 0,
      failed: parsed.failed ?? 0,
      retries: parsed.retries ?? 0,
      uploads: parsed.uploads ?? 0,
      uploadBytes: parsed.uploadBytes ?? 0,
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
    };
  } catch {
    return { requests: 0, failed: 0, retries: 0, uploads: 0, uploadBytes: 0, entries: [] };
  }
}

export async function savePlayerLedger(ledger: PlayerLedger) {
  await writeFile(FILE, JSON.stringify({ phase: "6.5b", separateFromPhase65a: true, remainingRequests: 200 - ledger.requests, ...ledger }, null, 2));
}

export async function countedPlayerRequest<T>(ledger: PlayerLedger, source: string, run: () => Promise<T>) {
  if (ledger.requests >= 200) throw new Error("request_budget_exceeded");
  const next: PlayerLedger = { ...ledger, requests: ledger.requests + 1, entries: [...ledger.entries] };
  try {
    const value = await run();
    next.entries.push({ at: new Date().toISOString(), source, ok: true, note: "ok" });
    await savePlayerLedger(next);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    return { ledger: next, value };
  } catch (error) {
    const message = error instanceof Error ? error.message : "request_failed";
    next.failed += 1;
    next.retries += 1;
    next.requests += 1;
    next.entries.push({ at: new Date().toISOString(), source, ok: false, note: message.slice(0, 180) });
    if (next.requests > 200) throw new Error("request_budget_exceeded");
    await savePlayerLedger(next);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    try {
      const value = await run();
      next.entries.push({ at: new Date().toISOString(), source, ok: true, note: "retry_ok" });
      await savePlayerLedger(next);
      return { ledger: next, value };
    } catch (retryError) {
      const retryMessage = retryError instanceof Error ? retryError.message : "retry_failed";
      next.failed += 1;
      next.entries.push({ at: new Date().toISOString(), source, ok: false, note: retryMessage.slice(0, 180) });
      await savePlayerLedger(next);
      return { ledger: next, value: null };
    }
  }
}
