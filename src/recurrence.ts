import type { EventItem, Occurrence } from "./types";

export const WEEKDAY_CODES = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

export function parseDateStr(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function localDateStr(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addDaysStr(dateStr: string, days: number): string {
  const d = parseDateStr(dateStr);
  d.setDate(d.getDate() + days);
  return localDateStr(d);
}

export function weekdayIndexMon(dateStr: string): number {
  const d = parseDateStr(dateStr);
  return (d.getDay() + 6) % 7;
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

function parseTimeMinutes(s: string): number | null {
  const t = (s || "").trim();
  if (!t) return null;
  const parts = t.split(":");
  if (parts.length !== 2) return null;
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatMinutes(mins: number): string {
  const m = ((mins % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
}

export function effectiveStartMinutes(ev: EventItem): number {
  if (ev.all_day) return 9 * 60;
  return parseTimeMinutes(ev.start_time) ?? 9 * 60;
}

export function occurrenceTimeLabel(ev: EventItem): string {
  if (ev.all_day) return "";
  const s = formatMinutes(effectiveStartMinutes(ev));
  const end = parseTimeMinutes(ev.end_time);
  if (end == null) return s;
  return `${s}-${formatMinutes(end)}`;
}

export function remindOffsetMinutes(remind: string): number | null {
  switch (remind) {
    case "at":
      return 0;
    case "5":
      return 5;
    case "15":
      return 15;
    case "30":
      return 30;
    case "60":
      return 60;
    case "1440":
      return 1440;
    default:
      return null;
  }
}

function dayNumber(dateStr: string): number {
  const d = parseDateStr(dateStr);
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
}

function mondayNumber(dateStr: string): number {
  return dayNumber(dateStr) - weekdayIndexMon(dateStr);
}

function matchesRule(ev: EventItem, start: string, d: string, interval: number): boolean {
  const startD = parseDateStr(start);
  const cur = parseDateStr(d);
  const delta = dayNumber(d) - dayNumber(start);
  if (delta < 0) return false;
  switch (ev.repeat) {
    case "daily":
      return delta % interval === 0;
    case "weekly": {
      const weeks = (mondayNumber(d) - mondayNumber(start)) / 7;
      if (weeks < 0 || weeks % interval !== 0) return false;
      const wd = weekdayIndexMon(d);
      const byday = (ev.byday || []).map((x) => x.toUpperCase()).filter((x) => WEEKDAY_CODES.includes(x));
      if (byday.length === 0) return wd === weekdayIndexMon(start);
      return byday.includes(WEEKDAY_CODES[wd]);
    }
    case "monthly": {
      const months = (cur.getFullYear() - startD.getFullYear()) * 12 + (cur.getMonth() - startD.getMonth());
      if (months < 0 || months % interval !== 0) return false;
      const target = Math.min(startD.getDate(), daysInMonth(cur.getFullYear(), cur.getMonth() + 1));
      return cur.getDate() === target;
    }
    case "yearly": {
      const months = (cur.getFullYear() - startD.getFullYear()) * 12 + (cur.getMonth() - startD.getMonth());
      if (months < 0 || months % (12 * interval) !== 0) return false;
      if (cur.getMonth() !== startD.getMonth()) return false;
      const target = Math.min(startD.getDate(), daysInMonth(cur.getFullYear(), cur.getMonth() + 1));
      return cur.getDate() === target;
    }
    default:
      return false;
  }
}

export function expandEventDates(ev: EventItem, from: string, to: string, max = 500): string[] {
  if (to < from || max <= 0) return [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ev.date)) return [];
  if (ev.repeat === "none" || !ev.repeat) {
    return ev.date >= from && ev.date <= to ? [ev.date] : [];
  }
  let end = to;
  if (ev.repeat_until && ev.repeat_until < end) end = ev.repeat_until;
  if (ev.date > end) return [];
  const interval = Math.max(1, ev.repeat_interval || 1);
  const countLimit = ev.repeat_count && ev.repeat_count > 0 ? ev.repeat_count : Number.MAX_SAFE_INTEGER;
  const out: string[] = [];
  let idx = 0;
  let guard = 0;
  let cur = ev.date;
  while (cur <= end && guard < 200000) {
    guard++;
    if (matchesRule(ev, ev.date, cur, interval)) {
      idx++;
      if (idx > countLimit) break;
      if (cur >= from) {
        out.push(cur);
        if (out.length >= max) break;
      }
    }
    cur = addDaysStr(cur, 1);
  }
  return out;
}

export function localDateTime(dateStr: string, minutes: number): Date {
  const d = parseDateStr(dateStr);
  const dayOffset = Math.floor(minutes / 1440);
  const m = minutes % 1440;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + dayOffset, Math.floor(m / 60), m % 60, 0, 0);
}

export function occurrenceStart(ev: EventItem, dateStr: string): Date {
  return localDateTime(dateStr, effectiveStartMinutes(ev));
}

function rfc3339Local(d: Date): string {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const pad = (n: number) => String(Math.floor(Math.abs(n))).padStart(2, "0");
  return `${localDateStr(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}

export function occurrenceFromEvent(ev: EventItem, dateStr: string): Occurrence {
  let remindAt: string | null = null;
  const off = remindOffsetMinutes(ev.remind);
  if (off != null) {
    const t = occurrenceStart(ev, dateStr);
    t.setMinutes(t.getMinutes() - off);
    remindAt = rfc3339Local(t);
  }
  return {
    event_id: ev.id,
    date: dateStr,
    start_time: ev.all_day ? "" : formatMinutes(parseTimeMinutes(ev.start_time) ?? 9 * 60),
    end_time: ev.all_day ? "" : formatMinutes(parseTimeMinutes(ev.end_time) ?? 10 * 60),
    all_day: ev.all_day,
    title: ev.title,
    notes: ev.notes,
    color: ev.color,
    remind: ev.remind,
    repeat: ev.repeat,
    recurring: ev.repeat !== "none",
    remind_at: remindAt,
  };
}

export function occurrencesForRange(events: EventItem[], from: string, to: string): Occurrence[] {
  const out: Occurrence[] = [];
  for (const ev of events) {
    for (const d of expandEventDates(ev, from, to)) {
      out.push(occurrenceFromEvent(ev, d));
    }
  }
  out.sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time) || a.title.localeCompare(b.title, "zh"));
  return out;
}
