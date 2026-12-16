/** Chasing: who owes you what, grouped by person, with a hard stop at three nudges. */

import { addWorkingDays, daysBetween, type ISODate } from './dates.ts';
import { CosError, type Item, type Org } from './model.ts';

export const MAX_CHASES = 3;
export const CHASE_FOLLOW_UP_WORKING_DAYS = 2;

export interface ChaseEntry {
  id: string;
  org: Org;
  ask: string;
  follow_up: ISODate | null;
  waiting_days: number;
  chases: number;
  /** The follow-up date has arrived or passed. */
  overdue: boolean;
  /** Three nudges already sent: call, reassign or take it back instead. */
  escalate: boolean;
}

export interface PersonRow {
  person: string;
  entries: ChaseEntry[];
  overdue: number;
  escalate: number;
}

export function isOverdue(item: Item, today: ISODate): boolean {
  return item.status === 'waiting' && item.follow_up !== null && item.follow_up <= today;
}

function toEntry(item: Item, today: ISODate): ChaseEntry {
  return {
    id: item.id,
    org: item.org,
    ask: item.ask,
    follow_up: item.follow_up,
    waiting_days: daysBetween(item.waiting_since ?? item.updated, today),
    chases: item.chases,
    overdue: isOverdue(item, today),
    escalate: item.chases >= MAX_CHASES,
  };
}

/** Everything people owe you, one row per person, longest-waiting first. */
export function chaseList(items: readonly Item[], today: ISODate): PersonRow[] {
  const byPerson = new Map<string, ChaseEntry[]>();
  for (const item of items) {
    if (item.status !== 'waiting' || item.waiting_on === null) continue;
    const entries = byPerson.get(item.waiting_on) ?? [];
    entries.push(toEntry(item, today));
    byPerson.set(item.waiting_on, entries);
  }
  const rows = [...byPerson.entries()].map(([person, entries]): PersonRow => {
    entries.sort((a, b) => b.waiting_days - a.waiting_days || a.id.localeCompare(b.id));
    return {
      person,
      entries,
      overdue: entries.filter((entry) => entry.overdue).length,
      escalate: entries.filter((entry) => entry.escalate).length,
    };
  });
  rows.sort((a, b) => b.overdue - a.overdue || a.person.localeCompare(b.person));
  return rows;
}

/** Records one nudge on a waiting item and pushes its follow-up date forward. */
export function markChased(item: Item, today: ISODate): Item {
  if (item.status !== 'waiting') {
    throw new CosError('not-waiting', `${item.id} is ${item.status}, not waiting`);
  }
  if (item.chases >= MAX_CHASES) {
    throw new CosError(
      'chase-limit',
      `${item.id} has been chased ${item.chases} times. Call them, give it to someone else, or take it back.`,
    );
  }
  return {
    ...item,
    chases: item.chases + 1,
    last_chased: today,
    follow_up: addWorkingDays(today, CHASE_FOLLOW_UP_WORKING_DAYS),
    updated: today,
  };
}

export interface ChaseMarkResult {
  chased: Item[];
  /** Overdue items left untouched because they already hit the limit. */
  atLimit: Item[];
}

/** One nudge to a person covers all of their overdue items. */
export function markPersonChased(items: readonly Item[], person: string, today: ISODate): ChaseMarkResult {
  const overdue = items.filter((item) => item.waiting_on === person && isOverdue(item, today));
  return {
    chased: overdue.filter((item) => item.chases < MAX_CHASES).map((item) => markChased(item, today)),
    atLimit: overdue.filter((item) => item.chases >= MAX_CHASES),
  };
}
