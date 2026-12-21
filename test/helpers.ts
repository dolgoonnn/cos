import { buildItem, type Item, type NewItem } from '../src/model.ts';
import type { Person } from '../src/people.ts';
import type { BoardContext } from '../src/rules.ts';

export const TODAY = '2026-12-16'; // a Wednesday

export const PEOPLE: Person[] = [
  { name: 'Sam', org: 'dreamon', channel: 'discord', handle: null, aliases: ['sam-gh'], role: 'Backend engineer', note: 'areas/team/sam.md' },
  { name: 'Alex', org: 'cmm', channel: 'slack', handle: null, aliases: [], role: null, note: null },
];

let counter = 0;

export function make(input: Partial<NewItem> & { created?: string } = {}, overrides: Partial<Item> = {}): Item {
  counter += 1;
  const { created, ...rest } = input;
  const item = buildItem(`cos-${TODAY}-${String(counter).padStart(3, '0')}`, { org: 'cmm', ask: 'Do the thing', ...rest }, created ?? TODAY);
  return { ...item, ...overrides };
}

export function ctx(items: Item[], extra: Partial<BoardContext> = {}): BoardContext {
  return { items, block: null, people: PEOPLE, today: TODAY, ...extra };
}

export function code(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof Error && 'code' in error && typeof error.code === 'string') return error.code;
    throw error;
  }
  return 'no-error';
}
