/** Inbox ageing and triage order: keeps a skipped day from burying the board. */

import { daysBetween, type ISODate } from './dates.ts';
import type { Item } from './model.ts';

export const INBOX_MAX_DAYS = 5;
export const TRIAGE_LIMIT = 15;

function isStale(item: Item, today: ISODate): boolean {
  return item.status === 'inbox' && daysBetween(item.created, today) >= INBOX_MAX_DAYS;
}

/** A request that has sat too long: it must be scheduled or declined, never dropped silently. */
export function isForced(item: Item, today: ISODate): boolean {
  return item.lane === 'request' && isStale(item, today);
}

/** Your own stale inbox items, returned already marked as expired. */
export function expireStale(items: readonly Item[], today: ISODate): Item[] {
  return items
    .filter((item) => item.lane === 'mine' && isStale(item, today))
    .map((item) => ({ ...item, status: 'dropped' as const, dropped_reason: 'expired', updated: today }));
}

function rank(item: Item, today: ISODate): number {
  if (isForced(item, today)) return 0;
  if (item.class === 'expedite') return 1;
  if (item.due !== null) return 2;
  return 3;
}

export interface TriageBatch {
  items: Item[];
  /** Inbox items left for the next sitting. */
  rolledOver: number;
}

/** The inbox in the order it should be decided, capped at one sitting. */
export function triageBatch(items: readonly Item[], today: ISODate, limit: number = TRIAGE_LIMIT): TriageBatch {
  const inbox = items.filter((item) => item.status === 'inbox');
  inbox.sort(
    (a, b) =>
      rank(a, today) - rank(b, today) ||
      (a.due ?? '9999-12-31').localeCompare(b.due ?? '9999-12-31') ||
      a.created.localeCompare(b.created) ||
      a.id.localeCompare(b.id),
  );
  return { items: inbox.slice(0, limit), rolledOver: Math.max(0, inbox.length - limit) };
}
