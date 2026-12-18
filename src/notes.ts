/** Phone-note intake: reads one Apple Notes note. Its text is never written to disk. */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { CosError, type Item } from './model.ts';
import { findAnyByRef } from './store.ts';

const READ_TIMEOUT_MS = 20_000;

/** The note name is passed as an argument, never spliced into the script. */
const SCRIPT = [
  'on run argv',
  'tell application "Notes" to return plaintext of (first note whose name is (item 1 of argv))',
  'end run',
];

export interface NoteLine {
  /** Stable reference for dedupe: `notes:<hash of the line>`. */
  ref: string;
  text: string;
}

export interface NoteRead {
  note: string;
  lines: NoteLine[];
  /** Lines skipped because an item with the same ref already exists. */
  already: number;
}

export type NoteReader = (name: string) => string;

function normalize(line: string): string {
  return line.toLowerCase().replace(/\s+/g, ' ').trim();
}

export function lineRef(line: string): string {
  return `notes:${createHash('sha1').update(normalize(line)).digest('hex').slice(0, 12)}`;
}

/** Strips list bullets and checkboxes that Notes or the user put in front of a line. */
function stripMarker(line: string): string {
  return line.replace(/^\s*(?:[-*•◦–]\s+|\[[ xX]?\]\s*|\d+[.)]\s+)*/u, '').trim();
}

/** One entry per non-empty line, without the note's own title and without repeats. */
export function parseNoteLines(plaintext: string, title: string): NoteLine[] {
  const lines: NoteLine[] = [];
  const seen = new Set<string>();
  const rows = plaintext.split(/\r\n|\r|\n|\u2028/);
  let first = true;
  for (const row of rows) {
    const text = stripMarker(row);
    if (text === '') continue;
    const isTitle = first && normalize(text) === normalize(title);
    first = false;
    if (isTitle) continue;
    const ref = lineRef(text);
    if (seen.has(ref)) continue;
    seen.add(ref);
    lines.push({ ref, text });
  }
  return lines;
}

/** Keeps only lines that no item, open or closed, was ever created from. */
export function freshLines(lines: readonly NoteLine[], items: readonly Item[]): NoteLine[] {
  return lines.filter((line) => findAnyByRef(items, line.ref) === null);
}

export function osascriptReader(name: string): string {
  try {
    return execFileSync('osascript', [...SCRIPT.flatMap((row) => ['-e', row]), '--', name], {
      encoding: 'utf8',
      timeout: READ_TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (/ETIMEDOUT|timed out/i.test(detail)) {
      throw new CosError('intake-failed', 'Notes did not answer. Allow this terminal to control Notes in System Settings, Privacy & Security, Automation.');
    }
    if (/-1743|not authori[sz]ed/i.test(detail)) {
      throw new CosError('intake-failed', 'Not allowed to read Notes. Allow it in System Settings, Privacy & Security, Automation.');
    }
    if (/-1719|-1728|Can.t get/i.test(detail)) {
      throw new CosError('intake-failed', `No note named "${name}" in Apple Notes`);
    }
    throw new CosError('intake-failed', 'Reading Apple Notes failed');
  }
}

export function readNote(name: string | null, items: readonly Item[], reader: NoteReader = osascriptReader): NoteRead {
  if (name === null) {
    throw new CosError('invalid-config', 'Set notes.inbox in config.yaml to the name of the note to read');
  }
  const lines = parseNoteLines(reader(name), name);
  const fresh = freshLines(lines, items);
  return { note: name, lines: fresh, already: lines.length - fresh.length };
}
