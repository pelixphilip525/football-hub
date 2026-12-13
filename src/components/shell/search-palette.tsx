"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

type Hit = { id: string; label: string; href: string; group: string };

export function SearchPalette({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ query: string; hits: Hit[]; elapsed: number } | null>(null);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const trimmed = query.trim();
  const hits = result?.query === trimmed ? result.hits : [];

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    if (trimmed.length < 2) return;
    const timer = window.setTimeout(() => {
      void fetch(`/search/suggest?q=${encodeURIComponent(trimmed)}`).then((response) => response.json()).then((body: { hits?: Hit[]; elapsedMs?: number }) => {
        setResult({ query: trimmed, hits: body.hits ?? [], elapsed: body.elapsedMs ?? 0 });
        setActive(0);
      }).catch(() => setResult({ query: trimmed, hits: [], elapsed: 0 }));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [trimmed]);

  function open(hit: Hit | undefined) {
    if (!hit) return;
    router.push(hit.href);
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-4 pt-24" role="presentation" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="search-title" className="w-full max-w-lg rounded-2xl border border-border bg-card p-4" onMouseDown={(event) => event.stopPropagation()}>
        <h2 id="search-title" className="font-display text-xl">Search</h2>
        <form className="mt-3" action="/search" method="get" onSubmit={() => onClose()}>
          <input
            ref={input}
            name="q"
            value={query}
            aria-label="Search Football Hub"
            aria-activedescendant={hits[active] ? `search-hit-${hits[active].id}` : undefined}
            placeholder="Club, player, match, competition"
            className="w-full rounded-lg border border-border bg-background px-3 py-2"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") { event.preventDefault(); setActive((value) => Math.min(hits.length - 1, value + 1)); }
              if (event.key === "ArrowUp") { event.preventDefault(); setActive((value) => Math.max(0, value - 1)); }
              if (event.key === "Enter" && hits[active]) { event.preventDefault(); open(hits[active]); }
              if (event.key === "Escape") onClose();
            }}
          />
        </form>
        <ul className="mt-3 max-h-80 space-y-1 overflow-y-auto" role="listbox">
          {hits.map((hit, index) => <li key={`${hit.group}-${hit.id}`} id={`search-hit-${hit.id}`} role="option" aria-selected={index === active}><button className={`w-full rounded-lg px-2 py-1 text-left text-sm ${index === active ? "bg-primary text-background" : ""}`} type="button" onClick={() => open(hit)}><span className="text-xs uppercase">{hit.group}</span> {hit.label}</button></li>)}
        </ul>
        {trimmed.length < 2 ? <p className="mt-3 text-sm text-muted">Enter at least two characters. Private squads and favorites are not searched.</p> : result?.query === trimmed && hits.length === 0 ? <p className="mt-3 text-sm text-muted">No stored record for that text.</p> : result?.query === trimmed ? <p className="mt-3 text-xs text-faint">Returned in {result.elapsed} ms. Enter opens the highlighted result.</p> : <p className="mt-3 text-sm text-muted">Searching stored records.</p>}
      </div>
    </div>
  );
}
