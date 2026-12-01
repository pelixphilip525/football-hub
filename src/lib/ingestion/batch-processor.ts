/**
 * Configurable batch processing with bounded memory and chunked work.
 */

export type BatchProcessorOptions<T> = {
  batchSize: number;
  items: readonly T[];
  processBatch: (chunk: T[], batchIndex: number) => Promise<void>;
  onBackpressure?: () => Promise<void> | void;
};

export const DEFAULT_BATCH_SIZES = {
  countries: 100,
  competitions: 50,
  teams: 50,
  players: 40,
  matches: 25,
  events: 100,
  statistics: 50,
  media: 30,
} as const;

export async function processInBatches<T>(
  options: BatchProcessorOptions<T>,
): Promise<{ batches: number; processed: number }> {
  const size = Math.max(1, options.batchSize);
  let batches = 0;
  let processed = 0;
  for (let i = 0; i < options.items.length; i += size) {
    const chunk = options.items.slice(i, i + size) as T[];
    await options.processBatch(chunk, batches);
    batches += 1;
    processed += chunk.length;
    if (options.onBackpressure) await options.onBackpressure();
  }
  return { batches, processed };
}

export function chunkArray<T>(items: readonly T[], batchSize: number): T[][] {
  const size = Math.max(1, batchSize);
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size) as T[]);
  }
  return out;
}
