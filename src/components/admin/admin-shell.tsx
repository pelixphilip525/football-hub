import Link from "next/link";
import { AdminThemeToggle } from "@/components/admin/theme-toggle";

const NAV = [
  { label: "Overview", href: "/admin" },
  { label: "Infrastructure", href: "/admin/infrastructure" },
  { label: "API providers", href: "/admin/providers" },
  { label: "Collection jobs", href: "/admin/jobs" },
  { label: "Schedules", href: "/admin/schedules" },
  { label: "Data coverage", href: "/admin/coverage" },
  { label: "Media library", href: "/admin/media" },
  { label: "Data quality", href: "/admin/quality" },
  { label: "Users", href: "/admin/users" },
  { label: "Backups", href: "/admin/backups" },
  { label: "System logs", href: "/admin/logs" },
  { label: "Settings", href: "/admin/settings" },
] as const;

export function AdminShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background text-foreground lg:grid lg:grid-cols-[240px_1fr]">
      <aside className="border-b border-border bg-card lg:border-r lg:border-b-0">
        <div className="flex items-center justify-between px-4 py-4">
          <p className="font-display text-xl tracking-tight">Administration</p>
          <AdminThemeToggle />
        </div>
        <nav aria-label="Administration" className="flex gap-2 overflow-x-auto px-3 pb-3 lg:block lg:space-y-1 lg:px-3 lg:pb-6">
          {NAV.map((item) => (
            <Link key={item.label} href={item.href} className="block rounded-lg px-3 py-2 text-sm font-medium whitespace-nowrap text-foreground hover:bg-elevated">{item.label}</Link>
          ))}
        </nav>
      </aside>
      <main className="mx-auto w-full max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}
