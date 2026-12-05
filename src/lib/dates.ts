/**
 * Date handling. All dates are plain calendar dates (YYYY-MM-DD) in the
 * store's local calendar; ranges are inclusive on both ends.
 *
 * Relative-range rules (the "yesterday" anchor is always `today - 1`, so a
 * partial day is never reported):
 *   - "Yesterday"   = today-1 .. today-1
 *   - "Last week"   = today-7 .. today-1   (7 complete days)
 *   - "This month"  = 1st of today's month .. today-1
 *   - "Last month"  = 1st .. last day of the previous calendar month
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export interface DateRange {
  startDate: string;
  endDate: string;
}

export class DateRangeError extends Error {}

/** Throws DateRangeError unless both dates are real YYYY-MM-DD dates and start <= end. */
export function assertRange(startDate: unknown, endDate: unknown): DateRange {
  if (!isIsoDate(startDate)) throw new DateRangeError(`start_date must be YYYY-MM-DD, got ${JSON.stringify(startDate)}`);
  if (!isIsoDate(endDate)) throw new DateRangeError(`end_date must be YYYY-MM-DD, got ${JSON.stringify(endDate)}`);
  if (startDate > endDate) throw new DateRangeError(`start_date ${startDate} is after end_date ${endDate}`);
  return { startDate, endDate };
}

export function inRange(date: string | null, range: DateRange): boolean {
  return date !== null && date >= range.startDate && date <= range.endDate;
}

export const PRESETS = ["yesterday", "last_week", "this_month", "last_month", "full_dataset"] as const;
export type Preset = (typeof PRESETS)[number];

export const PRESET_LABELS: Record<Preset, string> = {
  yesterday: "Yesterday",
  last_week: "Last week",
  this_month: "This month",
  last_month: "Last month",
  full_dataset: "May – Oct 2025 (full export)",
};

/**
 * Resolve a named preset to an exact inclusive range relative to `today`.
 * Throws DateRangeError when the preset has no complete days yet
 * (e.g. "This month" on the 1st).
 */
export function resolvePreset(preset: Preset, today: string): DateRange {
  if (!isIsoDate(today)) throw new DateRangeError(`today must be YYYY-MM-DD, got ${JSON.stringify(today)}`);
  const yesterday = addDays(today, -1);
  switch (preset) {
    case "yesterday":
      return { startDate: yesterday, endDate: yesterday };
    case "last_week":
      return { startDate: addDays(today, -7), endDate: yesterday };
    case "this_month": {
      const first = `${today.slice(0, 7)}-01`;
      if (first > yesterday) {
        throw new DateRangeError(`"This month" has no complete days yet: today (${today}) is the 1st.`);
      }
      return { startDate: first, endDate: yesterday };
    }
    case "last_month": {
      const firstOfThis = `${today.slice(0, 7)}-01`;
      const lastOfPrev = addDays(firstOfThis, -1);
      return { startDate: `${lastOfPrev.slice(0, 7)}-01`, endDate: lastOfPrev };
    }
    case "full_dataset":
      return { startDate: "2025-05-01", endDate: "2025-10-31" };
  }
}

/** Every calendar date from start to end inclusive. */
export function eachDay(range: DateRange): string[] {
  const days: string[] = [];
  for (let d = range.startDate; d <= range.endDate; d = addDays(d, 1)) days.push(d);
  return days;
}

/**
 * The dashboard's "today". The export ends in October 2025, so by default the
 * dashboard reports as of 2025-10-28 (yesterday = 2025-10-27, the last order
 * date in the file). Override with DASHBOARD_TODAY=YYYY-MM-DD, or set it to
 * "system" to use the server clock.
 */
export const DEFAULT_TODAY = "2025-10-28";

export function serverToday(): string {
  const env = process.env.DASHBOARD_TODAY?.trim();
  if (env === "system") return new Date().toISOString().slice(0, 10);
  if (env && isIsoDate(env)) return env;
  return DEFAULT_TODAY;
}
