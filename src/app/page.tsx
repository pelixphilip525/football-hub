import { siteConfig } from "@/config/site";

export default function HomePage() {
  return (
    <main className="bg-brand-glow relative flex flex-1 flex-col">
      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-6 py-16 sm:px-10">
        <p className="mb-4 text-sm font-medium tracking-[0.2em] text-primary uppercase">
          Phase {siteConfig.phase}
        </p>
        <h1 className="font-display text-5xl leading-none tracking-tight text-foreground sm:text-7xl">
          {siteConfig.name}
        </h1>
        <p className="mt-6 max-w-xl text-lg text-muted text-balance">
          {siteConfig.description} Foundation and architecture are in place —
          modules ship incrementally from the roadmap.
        </p>
        <div className="mt-10 flex flex-wrap gap-3 text-sm text-muted">
          <span className="rounded-[var(--radius-control)] border border-border bg-card px-3 py-1.5">
            {siteConfig.phaseLabel}
          </span>
          <span className="rounded-[var(--radius-control)] border border-border bg-card px-3 py-1.5">
            Next.js App Router
          </span>
          <span className="rounded-[var(--radius-control)] border border-border bg-card px-3 py-1.5">
            Docs in /docs
          </span>
        </div>
      </div>
    </main>
  );
}
