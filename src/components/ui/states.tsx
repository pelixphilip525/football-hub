import type { ReactNode } from "react";
import type { DataAvailability } from "@/lib/frontend/data-availability";

export function PageHeader({ title, eyebrow, children }: { title: string; eyebrow?: string; children?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        {eyebrow ? <p className="text-xs font-medium tracking-[0.16em] text-primary uppercase">{eyebrow}</p> : null}
        <h1 className="font-display text-3xl tracking-tight sm:text-4xl">{title}</h1>
      </div>
      {children}
    </header>
  );
}

export function SectionHeader({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="font-display text-xl tracking-tight">{title}</h2>
      {action}
    </div>
  );
}

export function EmptyState({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-border bg-card px-4 py-8 text-center" role="status">
      <p className="font-medium">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-muted">{detail}</p>
    </div>
  );
}

export function ErrorState({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="rounded-2xl border border-danger/40 bg-card px-4 py-6" role="alert">
      <p className="font-medium text-danger">{title}</p>
      <p className="mt-1 text-sm text-muted">{detail}</p>
    </div>
  );
}

const availabilityCopy: Record<DataAvailability, string> = {
  available: "Available",
  unavailable: "Unavailable",
  unverified: "Unverified",
  not_collected: "Not collected",
};

export function DataUnavailable({ availability, label }: { availability: DataAvailability; label: string }) {
  return (
    <p className="text-sm text-faint">
      {label}: {availabilityCopy[availability]}
    </p>
  );
}

export function Skeleton({ className = "h-4 w-full" }: { className?: string }) {
  return <div className={`animate-pulse rounded-lg bg-elevated ${className}`} aria-hidden="true" />;
}
