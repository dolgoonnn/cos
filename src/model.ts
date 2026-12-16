/** The item model: one request, task, release, review or duty on the board. */

import { isISODate, type ISODate } from './dates.ts';

export const ORGS = ['cmm', 'dreamon', 'personal'] as const;
export const STREAMS = ['dandar', 'job-search', 'family', 'finance', 'projects', 'health'] as const;
export const LANES = ['request', 'mine'] as const;
export const KINDS = ['build', 'answer', 'review', 'release', 'duty'] as const;
export const CLASSES = ['standard', 'expedite'] as const;
export const STATUSES = ['inbox', 'ready', 'doing', 'review', 'waiting', 'done', 'dropped'] as const;
export const DECISIONS = ['do', 'schedule', 'answer', 'delegate', 'decline'] as const;
export const SOURCES = [
  'slack',
  'discord',
  'viber',
  'clickup',
  'github',
  'notes',
  'recurring',
  'manual',
] as const;

export type Org = (typeof ORGS)[number];
export type Stream = (typeof STREAMS)[number];
export type Lane = (typeof LANES)[number];
export type Kind = (typeof KINDS)[number];
export type ItemClass = (typeof CLASSES)[number];
export type Status = (typeof STATUSES)[number];
export type Decision = (typeof DECISIONS)[number];
export type Source = (typeof SOURCES)[number];

/** Kinds that occupy a work slot while in `doing`. */
export const SLOT_KINDS: readonly Kind[] = ['build', 'release'];

export interface Item {
  id: string;
  org: Org;
  stream: Stream | null;
  lane: Lane;
  kind: Kind;
  class: ItemClass;
  status: Status;
  ask: string;
  requester: string | null;
  source: Source;
  source_ref: string | null;
  due: ISODate | null;
  decision: Decision | null;
  waiting_on: string | null;
  waiting_since: ISODate | null;
  follow_up: ISODate | null;
  chases: number;
  last_chased: ISODate | null;
  repo: string | null;
  worktree: string | null;
  pr: string | null;
  version: string | null;
  dropped_reason: string | null;
  carried_over: boolean;
  created: ISODate;
  updated: ISODate;
  body: string;
}

/** Fields a caller may supply when creating an item; the rest are defaulted. */
export interface NewItem {
  org: Org;
  ask: string;
  stream?: Stream | null;
  lane?: Lane;
  kind?: Kind;
  class?: ItemClass;
  status?: Status;
  requester?: string | null;
  source?: Source;
  source_ref?: string | null;
  due?: ISODate | null;
  decision?: Decision | null;
  waiting_on?: string | null;
  follow_up?: ISODate | null;
  repo?: string | null;
  worktree?: string | null;
  pr?: string | null;
  version?: string | null;
  body?: string;
}

export class CosError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'CosError';
    this.code = code;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isOneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (list as readonly string[]).includes(value);
}

function invalid(field: string, detail: string): CosError {
  return new CosError('invalid-item', `Field "${field}" ${detail}`);
}

function requiredString(data: Record<string, unknown>, field: string): string {
  const value = data[field];
  if (typeof value !== 'string' || value.trim() === '') throw invalid(field, 'must be a non-empty string');
  return value;
}

function optionalString(data: Record<string, unknown>, field: string): string | null {
  const value = data[field];
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw invalid(field, 'must be a string');
  return value;
}

function requiredEnum<T extends string>(
  data: Record<string, unknown>,
  field: string,
  list: readonly T[],
): T {
  const value = data[field];
  if (!isOneOf(list, value)) throw invalid(field, `must be one of: ${list.join(', ')}`);
  return value;
}

function optionalEnum<T extends string>(
  data: Record<string, unknown>,
  field: string,
  list: readonly T[],
): T | null {
  const value = data[field];
  if (value === undefined || value === null || value === '') return null;
  if (!isOneOf(list, value)) throw invalid(field, `must be one of: ${list.join(', ')}`);
  return value;
}

function requiredDate(data: Record<string, unknown>, field: string): ISODate {
  const value = data[field];
  if (!isISODate(value)) throw invalid(field, 'must be a YYYY-MM-DD date');
  return value;
}

function optionalDate(data: Record<string, unknown>, field: string): ISODate | null {
  const value = data[field];
  if (value === undefined || value === null || value === '') return null;
  if (!isISODate(value)) throw invalid(field, 'must be a YYYY-MM-DD date');
  return value;
}

/** Validates raw frontmatter into an Item. Throws CosError naming the bad field. */
export function parseItem(front: unknown, body: string): Item {
  if (!isRecord(front)) throw new CosError('invalid-item', 'Frontmatter is not a mapping');
  if (front['type'] !== 'cos-item') throw invalid('type', 'must be "cos-item"');
  const chases = front['chases'] ?? 0;
  if (typeof chases !== 'number' || !Number.isInteger(chases) || chases < 0) {
    throw invalid('chases', 'must be a non-negative integer');
  }
  return {
    id: requiredString(front, 'id'),
    org: requiredEnum(front, 'org', ORGS),
    stream: optionalEnum(front, 'stream', STREAMS),
    lane: requiredEnum(front, 'lane', LANES),
    kind: requiredEnum(front, 'kind', KINDS),
    class: requiredEnum(front, 'class', CLASSES),
    status: requiredEnum(front, 'status', STATUSES),
    ask: requiredString(front, 'ask'),
    requester: optionalString(front, 'requester'),
    source: requiredEnum(front, 'source', SOURCES),
    source_ref: optionalString(front, 'source_ref'),
    due: optionalDate(front, 'due'),
    decision: optionalEnum(front, 'decision', DECISIONS),
    waiting_on: optionalString(front, 'waiting_on'),
    waiting_since: optionalDate(front, 'waiting_since'),
    follow_up: optionalDate(front, 'follow_up'),
    chases,
    last_chased: optionalDate(front, 'last_chased'),
    repo: optionalString(front, 'repo'),
    worktree: optionalString(front, 'worktree'),
    pr: optionalString(front, 'pr'),
    version: optionalString(front, 'version'),
    dropped_reason: optionalString(front, 'dropped_reason'),
    carried_over: front['carried_over'] === true,
    created: requiredDate(front, 'created'),
    updated: requiredDate(front, 'updated'),
    body,
  };
}

/** Frontmatter in a stable key order. Empty optional fields are omitted. */
export function toFrontmatter(item: Item): Record<string, string | number | boolean> {
  const front: Record<string, string | number | boolean> = { type: 'cos-item' };
  const put = (key: string, value: string | number | boolean | null): void => {
    if (value !== null) front[key] = value;
  };
  put('id', item.id);
  put('org', item.org);
  put('stream', item.stream);
  put('lane', item.lane);
  put('kind', item.kind);
  put('class', item.class);
  put('status', item.status);
  put('ask', item.ask);
  put('requester', item.requester);
  put('source', item.source);
  put('source_ref', item.source_ref);
  put('due', item.due);
  put('decision', item.decision);
  put('waiting_on', item.waiting_on);
  put('waiting_since', item.waiting_since);
  put('follow_up', item.follow_up);
  if (item.chases > 0) front['chases'] = item.chases;
  put('last_chased', item.last_chased);
  put('repo', item.repo);
  put('worktree', item.worktree);
  put('pr', item.pr);
  put('version', item.version);
  put('dropped_reason', item.dropped_reason);
  if (item.carried_over) front['carried_over'] = true;
  put('created', item.created);
  put('updated', item.updated);
  return front;
}

/** Builds a complete Item from caller input and defaults. Does not check board rules. */
export function buildItem(id: string, input: NewItem, today: ISODate): Item {
  if (input.ask.trim() === '') throw invalid('ask', 'must be a non-empty string');
  const status = input.status ?? 'inbox';
  return {
    id,
    org: input.org,
    stream: input.stream ?? null,
    lane: input.lane ?? 'mine',
    kind: input.kind ?? 'build',
    class: input.class ?? 'standard',
    status,
    ask: input.ask.trim(),
    requester: input.requester ?? null,
    source: input.source ?? 'manual',
    source_ref: input.source_ref ?? null,
    due: input.due ?? null,
    decision: input.decision ?? null,
    waiting_on: input.waiting_on ?? null,
    waiting_since: status === 'waiting' ? today : null,
    follow_up: input.follow_up ?? null,
    chases: 0,
    last_chased: null,
    repo: input.repo ?? null,
    worktree: input.worktree ?? null,
    pr: input.pr ?? null,
    version: input.version ?? null,
    dropped_reason: null,
    carried_over: false,
    created: today,
    updated: today,
    body: input.body ?? '',
  };
}

export function isOpen(item: Item): boolean {
  return item.status !== 'done' && item.status !== 'dropped';
}
