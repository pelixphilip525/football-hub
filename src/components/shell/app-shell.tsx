"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useTheme } from "next-themes";
import {
  ArrowLeftRight,
  Award,
  BarChart3,
  CalendarDays,
  CircleUser,
  Flag,
  GitCompare,
  House,
  Landmark,
  LogIn,
  Newspaper,
  ScrollText,
  Shield,
  Sparkles,
  Star,
  Swords,
  Trophy,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";
import { BrandMark } from "./brand-mark";
import { desktopNavigation, mobileNavigation, type NavItem } from "./navigation";

const ICONS: Record<string, LucideIcon> = {
  Overview: House,
  Home: House,
  Matches: CalendarDays,
  Competitions: Trophy,
  Clubs: Shield,
  "National Teams": Flag,
  Players: UserRound,
  Coaches: Users,
  Stadiums: Landmark,
  Transfers: ArrowLeftRight,
  Statistics: BarChart3,
  Comparisons: GitCompare,
  Rankings: BarChart3,
  News: Newspaper,
  Legends: Sparkles,
  History: ScrollText,
  Awards: Award,
  Rivalries: Swords,
  "Dream XI": Sparkles,
  Calendar: CalendarDays,
  Favorites: Star,
  Profile: CircleUser,
  "Sign in": LogIn,
  Explore: Trophy,
  Teams: Flag,
};

function NavIcon({ label }: { label: string }) {
  const Icon = ICONS[label] ?? House;
  return <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />;
}

function NavLink({ item, pathname, onNavigate, iconOnly = false }: { item: NavItem; pathname: string; onNavigate?: () => void; iconOnly?: boolean }) {
  const current = item.href === "/"
    ? pathname === "/"
    : Boolean(item.href && (pathname === item.href || pathname.startsWith(`${item.href}/`)));
  const className = `flex items-center gap-2 rounded-lg px-3 py-2 text-sm ${iconOnly ? "justify-center px-2" : ""}`;
  if (!item.href) {
    return (
      <span className={`${className} text-faint`} aria-disabled="true">
        <NavIcon label={item.label} />
        {iconOnly ? <span className="sr-only">{item.label}</span> : item.label}
      </span>
    );
  }
  return (
    <Link
      href={item.href}
      aria-current={current ? "page" : undefined}
      aria-label={iconOnly ? item.label : undefined}
      onClick={onNavigate}
      className={`${className} ${current ? "bg-primary font-medium text-background" : "text-foreground hover:bg-elevated"}`}
    >
      <NavIcon label={item.label} />
      {iconOnly ? <span className="sr-only">{item.label}</span> : item.label}
    </Link>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [drawerPath, setDrawerPath] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [searchPath, setSearchPath] = useState<string | null>(null);
  const { resolvedTheme, setTheme } = useTheme();
  const open = drawerPath === pathname;
  const searchOpen = searchPath === pathname;

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchPath(pathname);
      }
      if (event.key === "Escape") {
        setSearchPath(null);
        setDrawerPath(null);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pathname]);

  if (pathname.startsWith("/auth")) return <>{children}</>;

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <aside className={`fixed inset-y-0 left-0 z-30 hidden border-r border-border bg-card lg:flex lg:flex-col ${collapsed ? "lg:w-20" : "lg:w-64"}`}>
        <div className="flex items-center gap-2 px-4 py-4">
          <BrandMark />
          {collapsed ? null : <span className="font-display text-lg tracking-tight">Football Hub</span>}
        </div>
        <nav aria-label="Primary" className="flex-1 space-y-5 overflow-y-auto px-3 pb-4">
          {desktopNavigation.map((group) => (
            <div key={group.id}>
              {collapsed ? null : <p className="px-3 pb-1 text-[11px] tracking-[0.14em] text-faint uppercase">{group.label}</p>}
              <div className="space-y-1">
                {group.items.map((item) => (
                  <NavLink key={item.label} item={item} pathname={pathname} iconOnly={collapsed} />
                ))}
              </div>
            </div>
          ))}
        </nav>
        <button type="button" className="m-3 rounded-lg border border-border px-3 py-2 text-sm" onClick={() => setCollapsed((value) => !value)}>
          {collapsed ? "Expand" : "Collapse"}
        </button>
      </aside>

      <div className={collapsed ? "lg:pl-20" : "lg:pl-64"}>
        <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-border bg-background/95 px-4 py-3 backdrop-blur">
          <button type="button" className="rounded-lg border border-border px-3 py-2 text-sm lg:hidden" aria-expanded={open} aria-controls="mobile-drawer" onClick={() => setDrawerPath(pathname)}>
            Menu
          </button>
          <Link href="/" className="flex min-w-0 items-center gap-2 lg:hidden">
            <BrandMark className="h-7 w-7 shrink-0" />
            <span className="hidden font-display tracking-tight sm:inline">Football Hub</span>
          </Link>
          <button type="button" className="ml-auto rounded-lg border border-border px-3 py-2 text-sm text-muted" onClick={() => setSearchPath(pathname)}>
            Search
            <span className="ml-2 hidden text-faint sm:inline">Ctrl K</span>
          </button>
          <button
            type="button"
            className="rounded-lg border border-border px-3 py-2 text-sm"
            onClick={() => setTheme(resolvedTheme === "light" ? "dark" : "light")}
            suppressHydrationWarning
          >
            {resolvedTheme === "light" ? "Dark" : "Light"}
          </button>
          <Link href="/auth/sign-in" className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-background">
            Account
          </Link>
        </header>
        <main className="mx-auto w-full max-w-[1600px] px-4 py-6 pb-24 lg:px-8 lg:pb-10">{children}</main>
      </div>

      {open ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button type="button" className="absolute inset-0 bg-black/60" aria-label="Close menu" onClick={() => setDrawerPath(null)} />
          <nav id="mobile-drawer" aria-label="Secondary" className="absolute inset-y-0 left-0 w-72 overflow-y-auto bg-card p-4">
            {desktopNavigation.map((group) => (
              <div key={group.id} className="mb-4">
                <p className="px-3 pb-1 text-[11px] tracking-[0.14em] text-faint uppercase">{group.label}</p>
                {group.items.map((item) => (
                  <NavLink key={item.label} item={item} pathname={pathname} onNavigate={() => setDrawerPath(null)} />
                ))}
              </div>
            ))}
          </nav>
        </div>
      ) : null}

      <nav aria-label="Mobile" className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-7 border-t border-border bg-card lg:hidden">
        {mobileNavigation.map((item) =>
          item.href ? (
            <Link key={item.label} href={item.href} aria-current={(item.href === "/" ? pathname === "/" : pathname === item.href || pathname.startsWith(`${item.href}/`)) ? "page" : undefined} className="flex flex-col items-center gap-1 px-0.5 py-2 text-[10px] leading-none">
              <NavIcon label={item.label} />
              {item.label}
            </Link>
          ) : (
            <span key={item.label} className="flex flex-col items-center gap-1 px-1 py-2 text-[11px] text-faint">
              <NavIcon label={item.label} />
              {item.label}
            </span>
          ),
        )}
      </nav>

      {searchOpen ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-4 pt-24" role="presentation" onMouseDown={() => setSearchPath(null)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="search-title"
            className="w-full max-w-lg rounded-2xl border border-border bg-card p-4"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <h2 id="search-title" className="font-display text-xl">Search</h2>
            <form action="/search" method="get" className="mt-3 flex gap-2">
              <input name="q" aria-label="Search Football Hub" placeholder="Competitions, clubs, national teams" className="w-full rounded-lg border border-border bg-background px-3 py-2" />
              <button className="rounded-lg bg-primary px-3 text-sm font-medium text-background" type="submit">Search</button>
            </form>
            <p className="mt-3 text-sm text-muted">Searches stored competitions, clubs, and national teams.</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
