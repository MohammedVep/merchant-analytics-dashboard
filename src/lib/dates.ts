/**
 * Date handling. All dates are plain calendar dates (YYYY-MM-DD) in the
 * store's local calendar; ranges are inclusive on both ends.
 *
 * Every relative range counts back from one fixed reference date,
 * REFERENCE_DATE = 2025-10-27, which acts as "today". Ranges run from y days
 * before the reference date to the day before it (2025-10-26), so the
 * reference date itself is never inside a relative range.
 *   - "Yesterday"   = 2025-10-26 .. 2025-10-26   (reference − 1)
 *   - "Last week"   = 2025-10-20 .. 2025-10-26   (reference − 7 .. reference − 1, 7 days)
 *   - "Last y days" = reference − y .. reference − 1
 *   - "This month"  = 2025-10-01 .. 2025-10-26   (1st of the reference month .. reference − 1)
 *   - "Last month"  = 2025-09-01 .. 2025-09-30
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
export function resolvePreset(preset: Preset, today: string = DEFAULT_TODAY): DateRange {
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
 * Fixed reference date: October 27, 2025. It acts as "today": "Last week",
 * "This month" and weekly buckets count back from it and end the day before
 * it (2025-10-26). It is a constant: no env var, clock or request can change it.
 */
export const REFERENCE_DATE = "2025-10-27";

/** The day before the reference date (2025-10-26): every relative range ends here. */
export const REFERENCE_YESTERDAY = addDays(REFERENCE_DATE, -1);

/** "Today" for the date rules is the reference date itself. */
export const DEFAULT_TODAY = REFERENCE_DATE;

/** Always the fixed reference date, 2025-10-27. */
export function serverToday(): string {
  return DEFAULT_TODAY;
}

/** Whole days from `a` to `b` (b − a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

/**
 * The last day of the 7-day week that contains `date`, where weeks are counted
 * back from the reference date: one week is "last week", ending on 2025-10-26
 * (the day before REFERENCE_DATE), the one before ends on 2025-10-19, and so on
 * (and forward: 2025-11-02, …).
 */
export function weekEndOnReferenceGrid(date: string): string {
  const offset = ((daysBetween(date, REFERENCE_YESTERDAY) % 7) + 7) % 7;
  return addDays(date, offset);
}
