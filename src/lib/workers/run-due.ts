type JobResult = { providerRequests: number; imported?: boolean; retryEligible?: boolean; reason?: string };

export async function runCollectorPasses(input: {
  budget: number;
  deadlineMs: number;
  now?: () => number;
  confirmed: () => Promise<number>;
  events: (remaining: number) => Promise<JobResult>;
  catalog: (remaining: number) => Promise<JobResult>;
  media: () => Promise<JobResult>;
}) {
  const now = input.now ?? Date.now;
  const jobs: Array<{ kind: "events" | "catalog" | "media" } & JobResult> = [];
  while (now() < input.deadlineMs) {
    let progress = false;
    const used = await input.confirmed();
    if (used < input.budget) {
      const events = await input.events(input.budget - used);
      jobs.push({ kind: "events", ...events });
      if (events.providerRequests > 0) progress = true;
      const afterEvents = await input.confirmed();
      if (afterEvents < input.budget && now() < input.deadlineMs) {
        const catalog = await input.catalog(input.budget - afterEvents);
        jobs.push({ kind: "catalog", ...catalog });
        if (catalog.providerRequests > 0) progress = true;
      }
    }
    if (now() >= input.deadlineMs) break;
    const media = await input.media();
    jobs.push({ kind: "media", ...media });
    if (media.providerRequests > 0) progress = true;
    if (!progress) break;
  }
  return jobs;
}
