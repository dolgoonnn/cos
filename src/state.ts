/** Local run state: source cursors with health, and the open block. Not part of the vault. */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { CosError, ORGS, isOneOf, isRecord } from './model.ts';
import type { Block } from './rules.ts';

export interface SourceState {
  /** Opaque position of the last item read; never advanced by a failed run. */
  cursor: string | null;
  last_ok: string | null;
  last_count: number;
  last_error: string | null;
  last_run: string | null;
}

export type Cursors = Record<string, SourceState>;

const EMPTY: SourceState = { cursor: null, last_ok: null, last_count: 0, last_error: null, last_run: null };

function readJson(path: string): unknown {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch {
    throw new CosError('corrupt-state', `State file is not valid JSON: ${path}`);
  }
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temp, path);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

export function parseCursors(data: unknown): Cursors {
  if (!isRecord(data)) return {};
  const cursors: Cursors = {};
  for (const [source, raw] of Object.entries(data)) {
    if (!isRecord(raw)) continue;
    cursors[source] = {
      cursor: stringOrNull(raw['cursor']),
      last_ok: stringOrNull(raw['last_ok']),
      last_count: typeof raw['last_count'] === 'number' ? raw['last_count'] : 0,
      last_error: stringOrNull(raw['last_error']),
      last_run: stringOrNull(raw['last_run']),
    };
  }
  return cursors;
}

export function loadCursors(path: string): Cursors {
  return parseCursors(readJson(path));
}

export function saveCursors(path: string, cursors: Cursors): void {
  writeJson(path, cursors);
}

/** Records a successful read. The cursor moves only when a new one is given. */
export function recordSuccess(
  cursors: Cursors,
  source: string,
  now: string,
  count: number,
  cursor: string | null,
): Cursors {
  const previous = cursors[source] ?? EMPTY;
  return {
    ...cursors,
    [source]: { cursor: cursor ?? previous.cursor, last_ok: now, last_count: count, last_error: null, last_run: now },
  };
}

/** Records a failed read. The cursor stays where it was, so nothing is skipped. */
export function recordFailure(cursors: Cursors, source: string, now: string, reason: string): Cursors {
  const previous = cursors[source] ?? EMPTY;
  return { ...cursors, [source]: { ...previous, last_error: reason, last_run: now } };
}

export interface SourceHealth {
  source: string;
  state: 'ok' | 'failed' | 'never' | 'manual';
  detail: string;
}

export function sourceHealth(
  cursors: Cursors,
  automatic: readonly string[],
  manual: readonly string[],
): SourceHealth[] {
  const rows = automatic.map((source): SourceHealth => {
    const state = cursors[source];
    if (state === undefined || state.last_run === null) {
      return { source, state: 'never', detail: 'never read' };
    }
    if (state.last_error !== null) return { source, state: 'failed', detail: state.last_error };
    return { source, state: 'ok', detail: `${state.last_count} new` };
  });
  return [...rows, ...manual.map((source): SourceHealth => ({ source, state: 'manual', detail: 'manual' }))];
}

/** One line a person can read at a glance; failures are shouted. */
export function healthLine(health: readonly SourceHealth[]): string {
  return health
    .map((row) => {
      if (row.state === 'ok') return `${row.source} ok (${row.detail})`;
      if (row.state === 'failed') return `${row.source} FAILED: ${row.detail}`;
      if (row.state === 'never') return `${row.source} NOT READ YET`;
      return `${row.source} manual`;
    })
    .join(' · ');
}

export function loadBlock(path: string): Block | null {
  const data = readJson(path);
  if (!isRecord(data)) return null;
  const org = data['org'];
  const opened = data['opened'];
  if (!isOneOf(ORGS, org) || typeof opened !== 'string') return null;
  return { org, opened };
}

export function saveBlock(path: string, block: Block | null): void {
  writeJson(path, block);
}
