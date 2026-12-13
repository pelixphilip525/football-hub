import { formatMatchKickoff } from "@/lib/football/kickoff-display";

export type CalendarView = "month" | "week" | "day";
export type CalendarRole = "live" | "upcoming" | "historical" | "postponed" | "cancelled" | "unavailable";

const DATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

export function safeTimeZone(value: string | null | undefined) {
  if (!value || value.length > 80) return "UTC";
  try {
    Intl.DateTimeFormat("en-GB", { timeZone: value }).format(new Date());
    return value;
  } catch {
    return "UTC";
  }
}

export function isDateKey(value: string) {
  if (!DATE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month! - 1 && date.getUTCDate() === day;
}

export function addDays(date: string, days: number) {
  const [year, month, day] = date.split("-").map(Number);
  const next = new Date(Date.UTC(year!, month! - 1, day! + days));
  return next.toISOString().slice(0, 10);
}

export function addMonths(date: string, months: number) {
  const [year, month, day] = date.split("-").map(Number);
  const next = new Date(Date.UTC(year!, month! - 1 + months, 1));
  const last = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day!, last));
  return next.toISOString().slice(0, 10);
}

export function todayInZone(now: Date, timeZone: string) {
  return localDateKey(now, timeZone);
}

function parts(instant: Date, timeZone: string) {
  const formatted = new Intl.DateTimeFormat("en-GB", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(instant);
  const value = Object.fromEntries(formatted.map((part) => [part.type, part.value]));
  return { year: value.year!, month: value.month!, day: value.day!, hour: value.hour === "24" ? "00" : value.hour!, minute: value.minute! };
}

export function localDateKey(instant: Date, timeZone: string) {
  const part = parts(instant, timeZone);
  return `${part.year}-${part.month}-${part.day}`;
}

export function localTime(instant: Date, timeZone: string) {
  const part = parts(instant, timeZone);
  return `${part.hour}:${part.minute}`;
}

export function calendarRole(status: string, kickoff: Date | null, now: Date): CalendarRole {
  if (status === "live") return "live";
  if (status === "postponed") return "postponed";
  if (status === "cancelled") return "cancelled";
  if (status === "finished" || status === "awarded" || status === "abandoned") return "historical";
  if (status === "scheduled" && kickoff && kickoff.getTime() >= now.getTime()) return "upcoming";
  if (status === "scheduled") return "historical";
  return "unavailable";
}

export function roleLabel(role: CalendarRole, status: string) {
  if (status === "scheduled" && role === "historical") return "Scheduled, kickoff passed";
  if (status === "finished") return "Finished";
  if (status === "awarded") return "Awarded";
  if (status === "abandoned") return "Abandoned";
  if (status === "live") return "Live";
  if (status === "postponed") return "Postponed";
  if (status === "cancelled") return "Cancelled";
  if (status === "suspended") return "Suspended";
  if (role === "upcoming") return "Upcoming";
  return "Unavailable";
}

export function bucketDate(input: { kickoff: Date | null; precision: string | null; timeZone: string }) {
  if (!input.kickoff) return null;
  const display = formatMatchKickoff({ kickoffAt: input.kickoff, kickoffPrecision: input.precision });
  if (!display.isoDate) return null;
  if (!display.showTime) return display.isoDate;
  return localDateKey(input.kickoff, input.timeZone);
}

export function visibleDays(anchor: string, view: CalendarView) {
  if (view === "day") return [anchor];
  if (view === "week") {
    const [year, month, day] = anchor.split("-").map(Number);
    const weekday = new Date(Date.UTC(year!, month! - 1, day)).getUTCDay();
    const start = addDays(anchor, -weekday);
    return Array.from({ length: 7 }, (_, index) => addDays(start, index));
  }
  const [year, month] = anchor.split("-").map(Number);
  const first = `${year}-${String(month).padStart(2, "0")}-01`;
  const firstWeekday = new Date(Date.UTC(year!, month! - 1, 1)).getUTCDay();
  const start = addDays(first, -firstWeekday);
  const last = new Date(Date.UTC(year!, month!, 0)).getUTCDate();
  const end = `${year}-${String(month).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
  const endWeekday = new Date(Date.UTC(year!, month! - 1, last)).getUTCDay();
  const span = (new Date(`${end}T00:00:00Z`).getTime() - new Date(`${start}T00:00:00Z`).getTime()) / 86400000 + (6 - endWeekday) + 1;
  return Array.from({ length: span }, (_, index) => addDays(start, index));
}

export function shiftAnchor(anchor: string, view: CalendarView, direction: -1 | 1) {
  if (view === "month") return addMonths(anchor, direction);
  if (view === "week") return addDays(anchor, direction * 7);
  return addDays(anchor, direction);
}

export function icsStamp(date: Date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

export function icsEscape(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}

export function buildIcs(events: Array<{ id: string; home: string; away: string; kickoff: Date }>, now: Date) {
  const body = events.map((event) => [
    "BEGIN:VEVENT",
    `UID:match-${event.id}@football-hub`,
    `DTSTAMP:${icsStamp(now)}`,
    `DTSTART:${icsStamp(event.kickoff)}`,
    `SUMMARY:${icsEscape(`${event.home} vs ${event.away}`)}`,
    "DESCRIPTION:Stored fixture download. This is not a live calendar subscription.",
    "END:VEVENT",
  ].join("\r\n")).join("\r\n");
  return `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Football Hub//Calendar//EN\r\nCALSCALE:GREGORIAN\r\nMETHOD:PUBLISH\r\n${body}${body ? "\r\n" : ""}END:VCALENDAR\r\n`;
}

export function icsEligible(status: string, kickoff: Date | null, precision: string | null, now: Date) {
  return calendarRole(status, kickoff, now) === "upcoming" && formatMatchKickoff({ kickoffAt: kickoff, kickoffPrecision: precision }).confirmedTime;
}
