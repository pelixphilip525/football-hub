type JobResult = { providerRequests: number; imported?: boolean; retryEligible?: boolean; reason?: string; category?: string };
const CATALOG = ["squads", "coaches", "transfers", "teams"] as const;

export async function runCollectorPasses(input: {
  budget: number;
  deadlineMs: number;
  now?: () => number;
  confirmed: () => Promise<number>;
  events: (remaining: number) => Promise<JobResult>;
  catalog: (remaining: number, category: (typeof CATALOG)[number]) => Promise<JobResult>;
  media: () => Promise<JobResult>;
}) {
  const now = input.now ?? Date.now;
  const jobs: Array<{ kind: "events" | "catalog" | "media" } & JobResult> = [];
  while (now() < input.deadlineMs) {
    let progress = false;
    let used = await input.confirmed();
    if (used < input.budget) {
      const events = await input.events(Math.min(4, input.budget - used));
      jobs.push({ kind: "events", ...events });
      if (events.providerRequests > 0) progress = true;
    }
    for (const category of CATALOG) {
      if (now() >= input.deadlineMs) break;
      used = await input.confirmed();
      if (used >= input.budget) break;
      const catalog = await input.catalog(1, category);
      jobs.push({ kind: "catalog", ...catalog, category });
      if (catalog.providerRequests > 0) progress = true;
    }
    if (now() >= input.deadlineMs) break;
    const media = await input.media();
    jobs.push({ kind: "media", ...media });
    if (media.providerRequests > 0) progress = true;
    if (!progress) break;
  }
  return jobs;
}
