import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { reserveRequest, reserveRetry, type MediaLedger } from "../../src/lib/media/budget";
import { loadLedger, saveLedger, type PersistedLedger } from "../phase65a/ledger";

const PHASE_FILE = join(process.cwd(), "docs", "ops", "phase65a1-request-ledger.json");

export async function loadContinuedLedger(): Promise<PersistedLedger> {
  const original = await loadLedger();
  if (original.requests < 35) throw new Error("original request ledger is missing Phase 6.5A consumption");
  return original;
}

export async function saveContinuedLedger(ledger: PersistedLedger) {
  await saveLedger(ledger);
  const phase = {
    phase: "6.5a.1",
    continues: "docs/ops/phase65a-request-ledger.json",
    reset: false,
    requests: ledger.requests,
    failed: ledger.failed,
    retries: ledger.retries,
    uploads: ledger.uploads,
    uploadBytes: ledger.uploadBytes,
    remainingRequests: 200 - ledger.requests,
    additionalRequests: ledger.requests - 35,
    entries: ledger.entries,
  };
  await writeFile(PHASE_FILE, JSON.stringify(phase, null, 2));
}

export async function countedRequest<T>(ledger: PersistedLedger, source: string, run: () => Promise<T>) {
  if (ledger.requests >= 200) throw new Error("request_budget_exceeded");
  let next: PersistedLedger = { ...ledger, ...reserveRequest(ledger), entries: [...ledger.entries] };
  try {
    const value = await run();
    next.entries.push({ at: new Date().toISOString(), source, ok: true, note: "ok" });
    await saveContinuedLedger(next);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    return { ledger: next, value };
  } catch (error) {
    const message = error instanceof Error ? error.message : "request_failed";
    const failedLedger: MediaLedger = { ...next, failed: next.failed + 1 };
    const retry = reserveRetry({ ...failedLedger, failed: failedLedger.failed - 1 });
    next = { ...retry, entries: [...next.entries, { at: new Date().toISOString(), source, ok: false, note: message.slice(0, 180) }] };
    await saveContinuedLedger(next);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    try {
      const value = await run();
      next.entries.push({ at: new Date().toISOString(), source, ok: true, note: "retry_ok" });
      await saveContinuedLedger(next);
      return { ledger: next, value };
    } catch (retryError) {
      const retryMessage = retryError instanceof Error ? retryError.message : "retry_failed";
      next.entries.push({ at: new Date().toISOString(), source, ok: false, note: retryMessage.slice(0, 180) });
      await saveContinuedLedger(next);
      return { ledger: next, value: null };
    }
  }
}
