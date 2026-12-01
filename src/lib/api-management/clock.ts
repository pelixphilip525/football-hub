import type { Clock } from "./types";

export const systemClock: Clock = {
  now: () => new Date(),
  sleep: (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, Math.max(0, ms));
    }),
};

/** Deterministic clock for tests — advance manually via `tick`. */
export function createFakeClock(startMs = Date.UTC(2026, 0, 1)): Clock & {
  tick: (ms: number) => void;
  currentMs: () => number;
} {
  let now = startMs;
  return {
    now: () => new Date(now),
    sleep: async (ms) => {
      now += Math.max(0, ms);
    },
    tick: (ms) => {
      now += Math.max(0, ms);
    },
    currentMs: () => now,
  };
}
