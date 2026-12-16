/** Board rules: which moves are allowed and which the tool refuses. Pure functions. */

import { addWorkingDays, type ISODate } from './dates.ts';
import { CosError, SLOT_KINDS, type Item, type Org, type Status } from './model.ts';
import { findPerson, type Person } from './people.ts';

export const DOING_LIMIT = 3;
export const EXPEDITE_LIMIT = 1;
export const DEFAULT_FOLLOW_UP_WORKING_DAYS = 2;

export interface Block {
  org: Org;
  opened: string;
}

export interface BoardContext {
  /** Every item on the board, including the one being moved. */
  items: readonly Item[];
  block: Block | null;
  people: readonly Person[];
  today: ISODate;
}

/** Statuses an item may be created in. `doing` and `review` must be reached by a move. */
export const CREATE_STATUSES: readonly Status[] = ['inbox', 'ready', 'waiting', 'done'];

const ALLOWED: Record<Status, readonly Status[]> = {
  inbox: ['ready', 'done', 'waiting', 'dropped'],
  ready: ['doing', 'waiting', 'done', 'dropped'],
  doing: ['review', 'waiting', 'ready', 'done'],
  review: ['done', 'doing'],
  waiting: ['ready', 'done', 'dropped'],
  done: [],
  dropped: ['inbox'],
};

export type ItemPatch = Partial<
  Pick<
    Item,
    | 'waiting_on'
    | 'follow_up'
    | 'decision'
    | 'repo'
    | 'worktree'
    | 'pr'
    | 'version'
    | 'due'
    | 'dropped_reason'
  >
>;

function occupiesSlot(item: Item): boolean {
  return item.status === 'doing' && SLOT_KINDS.includes(item.kind);
}

/** Checks the rules that depend on the rest of the board. Throws CosError on refusal. */
export function checkPlacement(item: Item, context: BoardContext): Item {
  if (item.status === 'waiting') {
    if (item.waiting_on === null) {
      throw new CosError('waiting-needs-person', 'A waiting item needs --waiting-on <person>');
    }
    const person = findPerson(context.people, item.waiting_on);
    if (person === null) {
      throw new CosError(
        'unknown-person',
        `"${item.waiting_on}" is not in the people list. Add them with: cos people add "${item.waiting_on}" --org <org>`,
      );
    }
    return {
      ...item,
      waiting_on: person.name,
      follow_up: item.follow_up ?? addWorkingDays(context.today, DEFAULT_FOLLOW_UP_WORKING_DAYS),
      waiting_since: item.waiting_since ?? context.today,
    };
  }

  if (item.status === 'doing') {
    const others = context.items.filter((other) => other.id !== item.id && other.org === item.org);
    if (item.class === 'expedite') {
      const running = others.filter((other) => other.status === 'doing' && other.class === 'expedite');
      if (running.length >= EXPEDITE_LIMIT) {
        throw new CosError(
          'expedite-slot-taken',
          `${item.org} already has an urgent item in progress (${running.map((r) => r.id).join(', ')}). Finish it first.`,
        );
      }
      return item;
    }
    if (context.block !== null && context.block.org !== item.org) {
      throw new CosError(
        'other-block-open',
        `A ${context.block.org} block is open. Close it, or mark this item urgent (--class expedite).`,
      );
    }
    if (SLOT_KINDS.includes(item.kind)) {
      const running = others.filter((other) => occupiesSlot(other) && other.class === 'standard');
      if (running.length >= DOING_LIMIT) {
        throw new CosError(
          'doing-limit',
          `${item.org} already has ${DOING_LIMIT} items in progress (${running.map((r) => r.id).join(', ')}). Finish or park one first.`,
        );
      }
    }
  }
  return item;
}

/** Moves an item to a new status, applying `patch` first. Returns the updated item. */
export function moveItem(item: Item, to: Status, context: BoardContext, patch: ItemPatch = {}): Item {
  if (item.status === to) {
    throw new CosError('no-change', `${item.id} is already ${to}`);
  }
  if (!ALLOWED[item.status].includes(to)) {
    const options = ALLOWED[item.status];
    throw new CosError(
      'bad-transition',
      `${item.id} cannot go from ${item.status} to ${to}. Allowed: ${options.length > 0 ? options.join(', ') : 'none'}`,
    );
  }

  let next: Item = { ...item, ...patch, status: to, updated: context.today };

  if (to === 'waiting') {
    const samePerson =
      item.waiting_on !== null &&
      next.waiting_on !== null &&
      findPerson(context.people, item.waiting_on)?.name === findPerson(context.people, next.waiting_on)?.name;
    next = {
      ...next,
      waiting_since: context.today,
      follow_up: patch.follow_up ?? item.follow_up,
      chases: samePerson ? item.chases : 0,
      last_chased: samePerson ? item.last_chased : null,
    };
  } else if (item.status === 'waiting') {
    next = { ...next, follow_up: null };
  }

  if (to === 'dropped' && next.dropped_reason === null) {
    next = { ...next, dropped_reason: 'declined' };
  }
  if (item.status === 'dropped') {
    next = { ...next, dropped_reason: null };
  }

  return checkPlacement(next, context);
}

/** Validates a freshly built item against the board before it is stored. */
export function admitItem(item: Item, context: BoardContext): Item {
  if (!CREATE_STATUSES.includes(item.status)) {
    throw new CosError(
      'bad-create-status',
      `An item cannot be created as ${item.status}. Create it, then move it.`,
    );
  }
  if (item.org !== 'personal' && item.stream !== null) {
    throw new CosError('stream-is-personal', 'Only personal items have a stream');
  }
  return checkPlacement(item, context);
}

/** Whether a block for `org` may open given the current block. */
export function openBlock(current: Block | null, org: Org, now: string): Block {
  if (current !== null) {
    throw new CosError(
      'block-open',
      current.org === org
        ? `A ${org} block is already open`
        : `A ${current.org} block is open. Close it before starting ${org}.`,
    );
  }
  return { org, opened: now };
}
