"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { EntityImage } from "@/components/football/entity-image";
import { deleteDreamSquad, duplicateDreamSquad, saveDreamSquad } from "@/lib/football/dream-xi-actions";
import { DREAM_DRAFT_KEY, FORMATION_IDS, FORMATIONS, positionWarning, remapFormation, type FormationId } from "@/lib/football/dream-xi";
import type { DreamPlayer } from "@/lib/football/dream-xi-store";

type Filters = { positions: string[]; countries: Array<{ id: string; name: string }>; clubs: Array<{ id: string; name: string }> };
type Pick = { slot: string; playerId: string };

export function DreamPitch({ mode, signedIn, squadId, canEdit, filters, suggested, initialQuery = "", initial }: {
  mode: "new" | "edit" | "view";
  signedIn: boolean;
  squadId?: string;
  canEdit: boolean;
  filters: Filters;
  suggested?: DreamPlayer | null;
  initialQuery?: string;
  initial: { name: string; formation: FormationId; description: string; isPublic: boolean; captainPlayerId: string | null; picks: Array<DreamPlayer & { slot: string }> };
}) {
  const router = useRouter();
  const [name, setName] = useState(initial.name);
  const [formation, setFormation] = useState<FormationId>(initial.formation);
  const [description, setDescription] = useState(initial.description);
  const [isPublic, setIsPublic] = useState(initial.isPublic);
  const [captainId, setCaptainId] = useState<string | null>(initial.captainPlayerId);
  const [cards, setCards] = useState<Record<string, DreamPlayer>>(() => Object.fromEntries(initial.picks.map((pick) => [pick.id, pick])));
  const [picks, setPicks] = useState<Pick[]>(initial.picks.map((pick) => ({ slot: pick.slot, playerId: pick.id })));
  const [displaced, setDisplaced] = useState<string[]>([]);
  const [selected, setSelected] = useState(FORMATIONS[initial.formation][0]?.id ?? "gk");
  const [notice, setNotice] = useState<string | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [results, setResults] = useState<DreamPlayer[]>([]);
  const [page, setPage] = useState(1);
  const [hasNext, setHasNext] = useState(false);
  const [query, setQuery] = useState({ q: initialQuery, position: "", country: "", club: "" });
  const skipPersist = useRef(mode === "new");
  const readOnly = mode === "view" || !canEdit;
  const slots = FORMATIONS[formation];

  useEffect(() => {
    if (mode === "view") return;
    if (skipPersist.current) {
      skipPersist.current = false;
      return;
    }
    localStorage.setItem(mode === "new" ? DREAM_DRAFT_KEY : `${DREAM_DRAFT_KEY}.${squadId ?? "new"}`, JSON.stringify({ name, formation, description, isPublic: false, captainPlayerId: captainId, cards, picks, displaced }));
  }, [captainId, cards, description, displaced, formation, mode, name, picks, squadId]);

  function restoreDraft() {
    const raw = localStorage.getItem(DREAM_DRAFT_KEY);
    if (!raw) {
      setNotice("No draft is stored in this browser.");
      return;
    }
    try {
      const draft = JSON.parse(raw) as { name: string; formation: FormationId; description: string; captainPlayerId: string | null; cards: Record<string, DreamPlayer>; picks: Pick[]; displaced: string[] };
      if (!FORMATION_IDS.includes(draft.formation)) return;
      setName(draft.name || "My Dream XI");
      setFormation(draft.formation);
      setDescription(draft.description ?? "");
      setIsPublic(false);
      setCaptainId(draft.captainPlayerId);
      setCards(draft.cards ?? {});
      setPicks(draft.picks ?? []);
      setDisplaced(draft.displaced ?? []);
    } catch {
      localStorage.removeItem(DREAM_DRAFT_KEY);
      setNotice("The stored draft could not be read.");
    }
  }

  const bySlot = useMemo(() => new Map(picks.map((pick) => [pick.slot, pick.playerId])), [picks]);

  function remember(player: DreamPlayer) {
    setCards((current) => ({ ...current, [player.id]: player }));
  }

  function place(player: DreamPlayer, slotId = selected) {
    if (readOnly) return;
    if (picks.some((pick) => pick.playerId === player.id && pick.slot !== slotId)) {
      setNotice("That player is already in this squad.");
      return;
    }
    remember(player);
    setPicks((current) => [...current.filter((pick) => pick.slot !== slotId && pick.playerId !== player.id), { slot: slotId, playerId: player.id }]);
    setDisplaced((current) => current.filter((id) => id !== player.id));
    const warning = positionWarning(player.position, slots.find((slot) => slot.id === slotId)?.line ?? "MF");
    setNotice(warning);
  }

  function remove(slotId: string) {
    const playerId = bySlot.get(slotId);
    setPicks((current) => current.filter((pick) => pick.slot !== slotId));
    if (playerId && playerId === captainId) setCaptainId(null);
  }

  function swap(from: string, to: string) {
    if (from === to) return;
    setPicks((current) => current.map((pick) => pick.slot === from ? { ...pick, slot: to } : pick.slot === to ? { ...pick, slot: from } : pick));
  }

  function changeFormation(next: FormationId) {
    const mapped = remapFormation(formation, next, picks);
    setFormation(next);
    setPicks(mapped.picks);
    setDisplaced((current) => [...new Set([...current, ...mapped.displaced])]);
    if (captainId && !mapped.picks.some((pick) => pick.playerId === captainId)) setCaptainId(null);
    if (mapped.displaced.length > 0) setNotice("Some players do not fit the new formation. They are listed as displaced.");
    setSelected(FORMATIONS[next][0]?.id ?? "gk");
  }

  async function search(nextPage = 1) {
    const params = new URLSearchParams({ page: String(nextPage), q: query.q, position: query.position, country: query.country, club: query.club });
    const response = await fetch(`/dream-xi/players?${params}`);
    if (!response.ok) {
      setNotice("Players could not be loaded.");
      return;
    }
    const body = await response.json() as { players: DreamPlayer[]; hasNext: boolean; page: number };
    setResults(body.players);
    setHasNext(body.hasNext);
    setPage(body.page);
  }

  async function save() {
    const result = await saveDreamSquad({ id: squadId, name, formation, isPublic, captainPlayerId: captainId, description, picks });
    if (!result.ok) {
      setNotice(result.error);
      return;
    }
    localStorage.removeItem(DREAM_DRAFT_KEY);
    setNotice(result.descriptionStored ? "Squad saved." : "Squad saved. The description stays in this browser because the stored squad has no description column.");
    router.push(`/dream-xi/${result.id}`);
    router.refresh();
  }

  function exportPng() {
    const canvas = document.createElement("canvas");
    canvas.width = 900;
    canvas.height = 1100;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#0B1018";
    ctx.fillRect(0, 0, 900, 1100);
    ctx.fillStyle = "#166534";
    ctx.fillRect(70, 120, 760, 860);
    ctx.strokeStyle = "#F8FAFC";
    ctx.lineWidth = 3;
    ctx.strokeRect(90, 140, 720, 820);
    ctx.beginPath();
    ctx.moveTo(90, 550);
    ctx.lineTo(810, 550);
    ctx.stroke();
    ctx.fillStyle = "#C5F82A";
    ctx.font = "600 28px sans-serif";
    ctx.fillText("Football Hub", 70, 58);
    ctx.fillStyle = "#F8FAFC";
    ctx.font = "700 36px sans-serif";
    ctx.fillText(name || "Dream XI", 70, 98);
    ctx.fillStyle = "#F59E0B";
    ctx.font = "20px sans-serif";
    ctx.fillText(formation, 700, 98);
    ctx.font = "18px sans-serif";
    slots.forEach((slot) => {
      const player = cards[bySlot.get(slot.id) ?? ""];
      const x = 70 + (slot.x / 100) * 760;
      const y = 120 + (slot.y / 100) * 860;
      ctx.fillStyle = "#111827";
      ctx.beginPath();
      ctx.arc(x, y, 28, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#F8FAFC";
      ctx.textAlign = "center";
      ctx.fillText(player ? player.name.slice(0, 18) : slot.label, x, y + 48);
      ctx.textAlign = "left";
    });
    const notes = Object.values(cards).flatMap((player) => player.asset?.attribution ? [`${player.name}: ${player.asset.attribution} (${player.asset.license})`] : []);
    ctx.fillStyle = "#94A3B8";
    ctx.font = "14px sans-serif";
    ctx.fillText(notes.length ? `Portrait attribution (not embedded): ${notes.join("; ").slice(0, 140)}` : "Portraits are not embedded. Placeholders stand in for approved media.", 70, 1040);
    const link = document.createElement("a");
    link.href = canvas.toDataURL("image/png");
    link.download = `${(name || "dream-xi").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`;
    link.click();
  }

  const picker = (
    <div className="space-y-3">
      <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); void search(1); }}>
        <input className="rounded-lg border border-border bg-card px-3 py-2 text-sm" aria-label="Search players" placeholder="Search stored players" value={query.q} onChange={(event) => setQuery({ ...query, q: event.target.value })} />
        <select className="rounded-lg border border-border bg-card px-2 py-2 text-sm" aria-label="Position" value={query.position} onChange={(event) => setQuery({ ...query, position: event.target.value })}><option value="">Any position</option>{filters.positions.map((code) => <option key={code} value={code}>{code.replaceAll("_", " ")}</option>)}</select>
        <select className="rounded-lg border border-border bg-card px-2 py-2 text-sm" aria-label="Nationality" value={query.country} onChange={(event) => setQuery({ ...query, country: event.target.value })}><option value="">Any nationality</option>{filters.countries.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
        <select className="rounded-lg border border-border bg-card px-2 py-2 text-sm" aria-label="Recorded club" value={query.club} onChange={(event) => setQuery({ ...query, club: event.target.value })}><option value="">Any recorded club</option>{filters.clubs.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
        <button className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-background" type="submit">Search</button>
      </form>
      <p className="text-xs text-faint">A recorded club is not a confirmed current club. Players without a portrait can still be selected.</p>
      <ul className="max-h-[28rem] space-y-2 overflow-auto">
        {results.map((player) => (
          <li key={player.id} className="rounded-xl border border-border bg-card p-2" draggable onDragStart={(event) => event.dataTransfer.setData("text/plain", `player:${player.id}`)}>
            <div className="flex items-center gap-2">
              <EntityImage asset={player.asset} kind="player" name={player.name} size={36} fit="cover" />
              <div className="min-w-0">
                <Link className="block truncate text-sm hover:text-primary" href={`/players/${player.slug}`}>{player.name}</Link>
                <p className="truncate text-xs text-faint">{[player.position, player.country, player.club].filter(Boolean).join(" · ") || "Details not stored"}</p>
              </div>
            </div>
            <button className="mt-2 text-xs text-primary" type="button" onClick={() => { remember(player); place(player); }}>Place in selected slot</button>
          </li>
        ))}
      </ul>
      <div className="flex justify-between text-sm">
        <button type="button" disabled={page <= 1} onClick={() => void search(page - 1)}>Previous</button>
        <button type="button" disabled={!hasNext} onClick={() => void search(page + 1)}>Next</button>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs tracking-[0.14em] text-primary uppercase">Dream XI</p>
          {readOnly ? <h1 className="font-display text-4xl">{name}</h1> : <input className="bg-transparent font-display text-4xl outline-none" aria-label="Squad name" value={name} onChange={(event) => setName(event.target.value)} />}
          <p className="text-sm text-muted">{formation}. No chemistry, price, or overall rating is stored.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="rounded-lg border border-border px-3 py-2 text-sm" type="button" onClick={exportPng}>Export PNG</button>
          {mode !== "view" ? null : squadId && isPublic ? <button className="rounded-lg border border-border px-3 py-2 text-sm" type="button" onClick={() => { navigator.clipboard.writeText(location.href); setNotice("Public link copied."); }}>Copy public link</button> : <p className="text-xs text-faint">A private squad has no share link.</p>}
        </div>
      </div>
      {notice ? <p className="text-sm text-muted" role="status">{notice}</p> : null}
      {suggested && mode === "new" ? <button className="text-sm text-primary" type="button" onClick={() => place(suggested)}>Place {suggested.name} from the player profile</button> : null}
      {mode === "new" ? <button className="text-sm text-primary" type="button" onClick={restoreDraft}>Restore draft on this device</button> : null}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-3">
          {readOnly ? null : (
            <div className="flex flex-wrap gap-2">
              <p className="w-full text-xs text-faint">Select a slot, then place a player. Drag a token onto another slot to swap.</p>
              <label className="text-sm">Formation <select className="ml-2 rounded-lg border border-border bg-card px-2 py-1" aria-label="Formation" value={formation} onChange={(event) => changeFormation(event.target.value as FormationId)}>{FORMATION_IDS.map((id) => <option key={id}>{id}</option>)}</select></label>
              <label className="text-sm"><input type="checkbox" className="mr-2" checked={isPublic} onChange={(event) => setIsPublic(event.target.checked)} />Public link</label>
            </div>
          )}
          <div className="relative aspect-[3/4] w-full overflow-hidden rounded-3xl border border-white/20 bg-[#166534]" aria-label="Football pitch">
            <svg viewBox="0 0 100 140" className="absolute inset-0 h-full w-full" aria-hidden="true">
              <rect x="8" y="8" width="84" height="124" fill="none" stroke="#F8FAFC" strokeWidth="0.6" />
              <line x1="8" y1="70" x2="92" y2="70" stroke="#F8FAFC" strokeWidth="0.6" />
              <circle cx="50" cy="70" r="9" fill="none" stroke="#F8FAFC" strokeWidth="0.6" />
              <rect x="28" y="8" width="44" height="18" fill="none" stroke="#F8FAFC" strokeWidth="0.6" />
              <rect x="28" y="114" width="44" height="18" fill="none" stroke="#F8FAFC" strokeWidth="0.6" />
            </svg>
            {slots.map((slot) => {
              const player = cards[bySlot.get(slot.id) ?? ""];
              const captain = player?.id === captainId;
              return (
                <button key={slot.id} type="button" aria-label={`${slot.label}${player ? `, ${player.name}` : ", empty"}${captain ? ", captain" : ""}`} aria-pressed={selected === slot.id} draggable={Boolean(player) && !readOnly} onDragStart={(event) => event.dataTransfer.setData("text/plain", `slot:${slot.id}`)} onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
                  const data = event.dataTransfer.getData("text/plain");
                  if (data.startsWith("slot:")) swap(data.slice(5), slot.id);
                  if (data.startsWith("player:")) {
                    const found = results.find((item) => item.id === data.slice(7)) ?? cards[data.slice(7)];
                    if (found) place(found, slot.id);
                  }
                }} onClick={() => setSelected(slot.id)} className={`absolute w-16 -translate-x-1/2 -translate-y-1/2 rounded-xl bg-[#111827]/90 p-1 text-center text-[10px] text-white ${selected === slot.id ? "ring-2 ring-[#C5F82A]" : ""} ${captain ? "outline outline-1 outline-[#F59E0B]" : ""}`} style={{ left: `${slot.x}%`, top: `${slot.y}%` }}>
                  <span className="block text-[9px] tracking-wide text-[#C5F82A] uppercase">{slot.label}{captain ? " · C" : ""}</span>
                  <span className="block truncate">{player?.name ?? "Empty"}</span>
                </button>
              );
            })}
          </div>
          <table className="w-full text-sm"><caption className="sr-only">Starting slots</caption><tbody>
            {slots.map((slot) => {
              const player = cards[bySlot.get(slot.id) ?? ""];
              return <tr key={slot.id} className="border-t border-border"><th className="py-1 text-left font-normal text-faint">{slot.label}</th><td>{player ? <Link className="hover:text-primary" href={`/players/${player.slug}`}>{player.name}</Link> : "Empty"}</td><td>{player && player.id === captainId ? "Captain" : ""}</td>{readOnly ? null : <td><button type="button" className="text-xs text-primary" onClick={() => { if (player) setCaptainId(player.id); }}>Captain</button> <button type="button" className="text-xs" onClick={() => remove(slot.id)}>Remove</button></td>}</tr>;
            })}
          </tbody></table>
          {displaced.length > 0 ? <div><h2 className="font-display text-lg">Displaced players</h2><ul>{displaced.map((id) => <li key={id} className="text-sm">{cards[id]?.name ?? "Stored player"} {readOnly ? null : <button className="text-primary" type="button" onClick={() => cards[id] && place(cards[id])}>Place in selected slot</button>}</li>)}</ul></div> : null}
          {readOnly ? null : <label className="block text-sm">Description <textarea className="mt-1 w-full rounded-lg border border-border bg-card px-3 py-2" aria-label="Description" maxLength={280} value={description} onChange={(event) => setDescription(event.target.value)} /></label>}
          {description ? <p className="text-xs text-faint">Description stays in this browser. The stored squad table has no description column.</p> : null}
          {readOnly ? null : <div className="flex flex-wrap gap-2">{signedIn ? <button className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-background" type="button" onClick={() => void save()}>Save squad</button> : <p className="text-sm text-muted">This draft stays on this device until you sign in and save.</p>}{squadId && canEdit ? <button className="rounded-lg border border-border px-3 py-2 text-sm" type="button" onClick={() => { if (confirm("Delete this squad?")) void deleteDreamSquad(squadId).then((result) => result.ok ? router.push("/dream-xi") : setNotice(result.error)); }}>Delete</button> : null}</div>}
          {mode === "view" && signedIn && squadId ? <button className="text-sm text-primary" type="button" onClick={() => void duplicateDreamSquad(squadId).then((result) => result.ok ? router.push(`/dream-xi/${result.id}/edit`) : setNotice(result.error))}>Duplicate</button> : null}
          {mode === "view" && canEdit && squadId ? <Link className="text-sm text-primary" href={`/dream-xi/${squadId}/edit`}>Edit</Link> : null}
        </div>
        {readOnly ? null : <aside className="hidden lg:block">{picker}</aside>}
      </div>
      {readOnly ? null : <div className="lg:hidden"><button className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-background" type="button" onClick={() => setDrawer(true)}>Choose players</button>{drawer ? <div className="fixed inset-0 z-40 overflow-auto bg-background p-4" role="dialog" aria-label="Choose players"><button className="mb-3 text-sm" type="button" onClick={() => setDrawer(false)}>Close</button>{picker}</div> : null}</div>}
    </div>
  );
}
