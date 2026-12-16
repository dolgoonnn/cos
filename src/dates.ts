/** Calendar-date helpers. All dates are `YYYY-MM-DD` strings handled in UTC. */

export type ISODate = string;

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export function isISODate(value: unknown): value is ISODate {
  if (typeof value !== 'string' || !ISO_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function toDate(date: ISODate): Date {
  return new Date(`${date}T00:00:00Z`);
}

function format(date: Date): ISODate {
  return date.toISOString().slice(0, 10);
}

/** Today's date in the machine's local time zone. */
export function localToday(now: Date = new Date()): ISODate {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(date: ISODate, days: number): ISODate {
  return format(new Date(toDate(date).getTime() + days * DAY_MS));
}

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export function daysBetween(from: ISODate, to: ISODate): number {
  return Math.round((toDate(to).getTime() - toDate(from).getTime()) / DAY_MS);
}

/** Monday = 0 … Sunday = 6. */
export function weekdayIndex(date: ISODate): number {
  return (toDate(date).getUTCDay() + 6) % 7;
}

export function isWeekend(date: ISODate): boolean {
  return weekdayIndex(date) >= 5;
}

/** Moves forward `days` working days, skipping Saturday and Sunday. */
export function addWorkingDays(date: ISODate, days: number): ISODate {
  let current = date;
  let remaining = days;
  while (remaining > 0) {
    current = addDays(current, 1);
    if (!isWeekend(current)) remaining -= 1;
  }
  return current;
}

export function isoWeek(date: ISODate): { year: number; week: number } {
  const thursday = toDate(addDays(date, 3 - weekdayIndex(date)));
  const year = thursday.getUTCFullYear();
  const jan4 = `${year}-01-04`;
  const firstThursday = toDate(addDays(jan4, 3 - weekdayIndex(jan4)));
  const week = 1 + Math.round((thursday.getTime() - firstThursday.getTime()) / (7 * DAY_MS));
  return { year, week };
}

/** Number of whole weeks since Monday 1970-01-05; stable index for biweekly cadences. */
export function weekIndex(date: ISODate): number {
  return Math.floor(daysBetween('1970-01-05', date) / 7);
}
