import { z } from "zod";

export const FORMATION_IDS = ["4-3-3", "4-4-2", "4-2-3-1", "3-4-3", "3-5-2", "5-3-2", "4-1-4-1", "4-3-2-1"] as const;
export type FormationId = (typeof FORMATION_IDS)[number];
export type Line = "GK" | "DF" | "MF" | "FW";

export type Slot = { id: string; label: string; line: Line; x: number; y: number };

const slot = (id: string, label: string, line: Line, x: number, y: number): Slot => ({ id, label, line, x, y });

export const FORMATIONS: Record<FormationId, Slot[]> = {
  "4-3-3": [
    slot("gk", "GK", "GK", 50, 88),
    slot("lb", "LB", "DF", 16, 68), slot("lcb", "LCB", "DF", 38, 72), slot("rcb", "RCB", "DF", 62, 72), slot("rb", "RB", "DF", 84, 68),
    slot("lcm", "LCM", "MF", 30, 46), slot("cm", "CM", "MF", 50, 50), slot("rcm", "RCM", "MF", 70, 46),
    slot("lw", "LW", "FW", 18, 20), slot("st", "ST", "FW", 50, 14), slot("rw", "RW", "FW", 82, 20),
  ],
  "4-4-2": [
    slot("gk", "GK", "GK", 50, 88),
    slot("lb", "LB", "DF", 16, 68), slot("lcb", "LCB", "DF", 38, 72), slot("rcb", "RCB", "DF", 62, 72), slot("rb", "RB", "DF", 84, 68),
    slot("lm", "LM", "MF", 16, 44), slot("lcm", "LCM", "MF", 38, 48), slot("rcm", "RCM", "MF", 62, 48), slot("rm", "RM", "MF", 84, 44),
    slot("ls", "LS", "FW", 38, 18), slot("rs", "RS", "FW", 62, 18),
  ],
  "4-2-3-1": [
    slot("gk", "GK", "GK", 50, 88),
    slot("lb", "LB", "DF", 16, 70), slot("lcb", "LCB", "DF", 38, 74), slot("rcb", "RCB", "DF", 62, 74), slot("rb", "RB", "DF", 84, 70),
    slot("ldm", "LDM", "MF", 38, 54), slot("rdm", "RDM", "MF", 62, 54),
    slot("lw", "LW", "MF", 18, 34), slot("am", "AM", "MF", 50, 32), slot("rw", "RW", "MF", 82, 34),
    slot("st", "ST", "FW", 50, 14),
  ],
  "3-4-3": [
    slot("gk", "GK", "GK", 50, 88),
    slot("lcb", "LCB", "DF", 28, 72), slot("cb", "CB", "DF", 50, 76), slot("rcb", "RCB", "DF", 72, 72),
    slot("lm", "LM", "MF", 16, 48), slot("lcm", "LCM", "MF", 38, 52), slot("rcm", "RCM", "MF", 62, 52), slot("rm", "RM", "MF", 84, 48),
    slot("lw", "LW", "FW", 18, 20), slot("st", "ST", "FW", 50, 14), slot("rw", "RW", "FW", 82, 20),
  ],
  "3-5-2": [
    slot("gk", "GK", "GK", 50, 88),
    slot("lcb", "LCB", "DF", 28, 72), slot("cb", "CB", "DF", 50, 76), slot("rcb", "RCB", "DF", 72, 72),
    slot("lwb", "LWB", "MF", 14, 48), slot("lcm", "LCM", "MF", 32, 52), slot("cm", "CM", "MF", 50, 46), slot("rcm", "RCM", "MF", 68, 52), slot("rwb", "RWB", "MF", 86, 48),
    slot("ls", "LS", "FW", 38, 18), slot("rs", "RS", "FW", 62, 18),
  ],
  "5-3-2": [
    slot("gk", "GK", "GK", 50, 88),
    slot("lwb", "LWB", "DF", 12, 64), slot("lcb", "LCB", "DF", 30, 72), slot("cb", "CB", "DF", 50, 76), slot("rcb", "RCB", "DF", 70, 72), slot("rwb", "RWB", "DF", 88, 64),
    slot("lcm", "LCM", "MF", 30, 46), slot("cm", "CM", "MF", 50, 42), slot("rcm", "RCM", "MF", 70, 46),
    slot("ls", "LS", "FW", 38, 18), slot("rs", "RS", "FW", 62, 18),
  ],
  "4-1-4-1": [
    slot("gk", "GK", "GK", 50, 88),
    slot("lb", "LB", "DF", 16, 70), slot("lcb", "LCB", "DF", 38, 74), slot("rcb", "RCB", "DF", 62, 74), slot("rb", "RB", "DF", 84, 70),
    slot("dm", "DM", "MF", 50, 56),
    slot("lm", "LM", "MF", 16, 38), slot("lcm", "LCM", "MF", 38, 40), slot("rcm", "RCM", "MF", 62, 40), slot("rm", "RM", "MF", 84, 38),
    slot("st", "ST", "FW", 50, 16),
  ],
  "4-3-2-1": [
    slot("gk", "GK", "GK", 50, 88),
    slot("lb", "LB", "DF", 16, 70), slot("lcb", "LCB", "DF", 38, 74), slot("rcb", "RCB", "DF", 62, 74), slot("rb", "RB", "DF", 84, 70),
    slot("lcm", "LCM", "MF", 28, 50), slot("cm", "CM", "MF", 50, 54), slot("rcm", "RCM", "MF", 72, 50),
    slot("lam", "LAM", "MF", 36, 30), slot("ram", "RAM", "MF", 64, 30),
    slot("st", "ST", "FW", 50, 14),
  ],
};

export function formationSlots(id: string): Slot[] | null {
  return FORMATION_IDS.includes(id as FormationId) ? FORMATIONS[id as FormationId] : null;
}

export function lineForPosition(code: string | null | undefined): Line | null {
  if (!code) return null;
  const key = code.toLowerCase().replace(/[\s-]+/g, "_");
  if (["gk", "goalkeeper"].includes(key)) return "GK";
  if (["df", "cb", "lb", "rb", "lwb", "rwb", "wb", "defender", "centre_back", "center_back", "left_back", "right_back", "wing_back"].includes(key)) return "DF";
  if (["mf", "cm", "dm", "am", "lm", "rm", "cdm", "cam", "midfielder", "central_midfield", "defensive_midfield", "attacking_midfield"].includes(key)) return "MF";
  if (["fw", "st", "cf", "lw", "rw", "ss", "forward", "attacker", "striker", "winger"].includes(key)) return "FW";
  return null;
}

export function positionWarning(position: string | null | undefined, line: Line) {
  const stored = lineForPosition(position);
  if (!stored || stored === line) return null;
  return `Stored position is ${position}. This slot is ${line}. No ability rating is stored.`;
}

const pickSchema = z.object({ playerId: z.string().uuid(), slot: z.string().trim().min(1).max(16) });

export const squadDraftSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(80),
  formation: z.enum(FORMATION_IDS),
  isPublic: z.boolean(),
  captainPlayerId: z.string().uuid().nullable(),
  description: z.string().trim().max(280).optional(),
  picks: z.array(pickSchema).max(11),
}).strict().superRefine((value, context) => {
  const slots = FORMATIONS[value.formation];
  const seenSlots = new Set<string>();
  const seenPlayers = new Set<string>();
  for (const pick of value.picks) {
    if (!slots.some((item) => item.id === pick.slot)) context.addIssue({ code: "custom", message: "Unknown slot", path: ["picks"] });
    if (seenSlots.has(pick.slot)) context.addIssue({ code: "custom", message: "Duplicate slot", path: ["picks"] });
    if (seenPlayers.has(pick.playerId)) context.addIssue({ code: "custom", message: "Duplicate player", path: ["picks"] });
    seenSlots.add(pick.slot);
    seenPlayers.add(pick.playerId);
  }
  if (value.captainPlayerId && !seenPlayers.has(value.captainPlayerId)) {
    context.addIssue({ code: "custom", message: "Captain must be in the squad", path: ["captainPlayerId"] });
  }
});

export type SquadDraft = z.infer<typeof squadDraftSchema>;

export function remapFormation(from: FormationId, to: FormationId, picks: Array<{ slot: string; playerId: string }>) {
  if (from === to) return { picks, displaced: [] as string[] };
  const next: Array<{ slot: string; playerId: string }> = [];
  const displaced: string[] = [];
  for (const line of ["GK", "DF", "MF", "FW"] as const) {
    const oldSlots = FORMATIONS[from].filter((item) => item.line === line);
    const newSlots = FORMATIONS[to].filter((item) => item.line === line);
    const players = oldSlots.flatMap((item) => picks.filter((pick) => pick.slot === item.id).map((pick) => pick.playerId));
    players.forEach((playerId, index) => {
      const slot = newSlots[index];
      if (slot) next.push({ slot: slot.id, playerId });
      else displaced.push(playerId);
    });
  }
  return { picks: next, displaced };
}

export function canReadSquad(ownerId: string, isPublic: boolean, viewerId: string | null) {
  return isPublic || viewerId === ownerId;
}

export const DREAM_DRAFT_KEY = "fh.dream-xi.draft";
