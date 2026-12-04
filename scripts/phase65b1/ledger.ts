import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const FILE = join(process.cwd(), "docs", "ops", "phase65b1-request-ledger.json");

export type PhaseLedger = {
  requests: number;
  failed: number;
  retries: number;
  uploads: number;
  uploadBytes: number;
  entries: Array<{ at: string; source: string; ok: boolean; note: string }>;
};

export async function loadPhaseLedger(): Promise<PhaseLedger> {
  try {
    const parsed = JSON.parse(await readFile(FILE, "utf8")) as PhaseLedger;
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

export async function savePhaseLedger(ledger: PhaseLedger) {
  await writeFile(FILE, JSON.stringify({
    phase: "6.5b.1",
    separateFromEarlierPhases: true,
    limit: 100,
    remainingRequests: 100 - ledger.requests,
    ...ledger,
  }, null, 2));
}

export async function countedPhaseRequest<T>(ledger: PhaseLedger, source: string, run: () => Promise<T>) {
  if (ledger.requests >= 100) throw new Error("request_budget_exceeded");
  const next: PhaseLedger = { ...ledger, requests: ledger.requests + 1, entries: [...ledger.entries] };
  try {
    const value = await run();
    next.entries.push({ at: new Date().toISOString(), source, ok: true, note: "ok" });
    await savePhaseLedger(next);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    return { ledger: next, value };
  } catch (error) {
    const message = error instanceof Error ? error.message : "request_failed";
    next.failed += 1;
    next.entries.push({ at: new Date().toISOString(), source, ok: false, note: message.slice(0, 180) });
    await savePhaseLedger(next);
    return { ledger: next, value: null, failed: true as const, note: message };
  }
}
