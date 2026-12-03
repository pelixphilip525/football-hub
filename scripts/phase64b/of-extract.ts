import { normalizeClubName } from "../phase62/import-helpers";

export type OfMatchRow = {
  date: string | null;
  team1: string;
  team2: string;
  homeFt: number | null;
  awayFt: number | null;
  finished: boolean;
  externalId: string;
  roundName: string | null;
  sourceStatus: string | null;
  scorePresentInSource: boolean;
};

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function parseFt(raw: unknown): { home: number | null; away: number | null; present: boolean } {
  const rec = asRecord(raw);
  if (rec?.ft && Array.isArray(rec.ft) && rec.ft.length >= 2) {
    const h = Number(rec.ft[0]);
    const a = Number(rec.ft[1]);
    return {
      home: Number.isFinite(h) ? h : null,
      away: Number.isFinite(a) ? a : null,
      present: Number.isFinite(h) && Number.isFinite(a),
    };
  }
  const h = Number(rec?.ft1 ?? rec?.score1);
  const a = Number(rec?.ft2 ?? rec?.score2);
  const present = Number.isFinite(h) && Number.isFinite(a);
  return { home: present ? h : null, away: present ? a : null, present };
}

function sourceStatus(m: Record<string, unknown>, ftPresent: boolean): string | null {
  const raw = String(m.status ?? m.state ?? m.comment ?? m.notes ?? "").toLowerCase();
  if (raw.includes("postpon")) return "postponed";
  if (raw.includes("cancel")) return "cancelled";
  if (raw.includes("abandon")) return "abandoned";
  if (raw.includes("award")) return "awarded";
  if (ftPresent) return "finished";
  if (m.date) return "scheduled_or_unspecified";
  return "unspecified";
}

function pushMatch(out: OfMatchRow[], item: unknown, roundName: string | null) {
  const m = asRecord(item);
  if (!m) return;
  const team1 = String(m.team1 ?? m.home ?? "").trim();
  const team2 = String(m.team2 ?? m.away ?? "").trim();
  const date = m.date != null ? String(m.date).slice(0, 10) : null;
  if (!team1 || !team2) return;
  const ft = parseFt(m.score ?? m);
  out.push({
    date,
    team1,
    team2,
    homeFt: ft.home,
    awayFt: ft.away,
    finished: ft.present,
    externalId:
      (typeof m.id === "string" && m.id) ||
      `${date ?? "unknown"}:${normalizeClubName(team1)}:${normalizeClubName(team2)}`,
    roundName: roundName ?? (m.round != null ? String(m.round) : m.round_name != null ? String(m.round_name) : null),
    sourceStatus: sourceStatus(m, ft.present),
    scorePresentInSource: ft.present,
  });
}

export function extractOpenFootballMatches(payload: unknown): OfMatchRow[] {
  const root = asRecord(payload);
  const out: OfMatchRow[] = [];
  if (Array.isArray(root?.matches)) {
    for (const item of root.matches) pushMatch(out, item, null);
  }
  if (Array.isArray(root?.rounds)) {
    for (const round of root.rounds) {
      const r = asRecord(round);
      const roundName = r?.name != null ? String(r.name) : null;
      if (Array.isArray(r?.matches)) {
        for (const item of r.matches) pushMatch(out, item, roundName);
      }
    }
  }
  if (!out.length && Array.isArray(payload)) {
    for (const item of payload) pushMatch(out, item, null);
  }
  return out;
}
