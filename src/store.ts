/** Item files on disk: one markdown file with YAML frontmatter per item. */

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import type { ISODate } from './dates.ts';
import { CosError, isOpen, parseItem, toFrontmatter, type Item } from './model.ts';

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

export interface ItemProblem {
  file: string;
  message: string;
}

export interface LoadResult {
  items: Item[];
  /** Files that could not be read as items. They are skipped, never deleted. */
  problems: ItemProblem[];
}

export function renderItemFile(item: Item): string {
  const front = stringify(toFrontmatter(item), { lineWidth: 0 }).trimEnd();
  const body = item.body.trim();
  return body === '' ? `---\n${front}\n---\n` : `---\n${front}\n---\n\n${body}\n`;
}

export function parseItemFile(text: string): Item {
  const match = FRONTMATTER_RE.exec(text);
  if (match === null) throw new CosError('invalid-item', 'File has no frontmatter block');
  const front: unknown = parse(match[1] ?? '');
  return parseItem(front, (match[2] ?? '').trim());
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error;
}

export class ItemStore {
  readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
  }

  private path(id: string): string {
    return join(this.dir, `${id}.md`);
  }

  load(): LoadResult {
    const result: LoadResult = { items: [], problems: [] };
    if (!existsSync(this.dir)) return result;
    for (const file of readdirSync(this.dir).sort()) {
      if (!file.endsWith('.md')) continue;
      try {
        const item = parseItemFile(readFileSync(join(this.dir, file), 'utf8'));
        if (`${item.id}.md` !== file) {
          throw new CosError('invalid-item', `id "${item.id}" does not match the file name`);
        }
        result.items.push(item);
      } catch (error) {
        result.problems.push({ file, message: error instanceof Error ? error.message : String(error) });
      }
    }
    return result;
  }

  get(id: string): Item {
    const path = this.path(id);
    if (!existsSync(path)) throw new CosError('not-found', `No item ${id}`);
    return parseItemFile(readFileSync(path, 'utf8'));
  }

  /** Overwrites an existing item atomically. */
  save(item: Item): void {
    const path = this.path(item.id);
    if (!existsSync(path)) throw new CosError('not-found', `No item ${item.id}`);
    const temp = `${path}.${process.pid}.tmp`;
    writeFileSync(temp, renderItemFile(item));
    renameSync(temp, path);
  }

  /**
   * Stores a new item under the next free id for `today`.
   * `prepare` receives the allocated id and returns the item to write, so board
   * rules can run before anything reaches disk. The file is created exclusively,
   * so two writers can never claim the same id.
   */
  create(today: ISODate, prepare: (id: string) => Item): Item {
    mkdirSync(this.dir, { recursive: true });
    const prefix = `cos-${today}-`;
    const taken = readdirSync(this.dir).filter((file) => file.startsWith(prefix)).length;
    for (let counter = taken + 1; counter < taken + 1000; counter += 1) {
      const id = `${prefix}${String(counter).padStart(3, '0')}`;
      const item = prepare(id);
      try {
        writeFileSync(this.path(id), renderItemFile(item), { flag: 'wx' });
        return item;
      } catch (error) {
        if (isNodeError(error) && error.code === 'EEXIST') continue;
        throw error;
      }
    }
    throw new CosError('id-exhausted', `Could not allocate an id for ${today}`);
  }
}

/** The open item already tracking this source, if any. */
export function findOpenByRef(items: readonly Item[], ref: string): Item | null {
  return items.find((item) => item.source_ref === ref && isOpen(item)) ?? null;
}

/** Any item, open or closed, that came from this source. */
export function findAnyByRef(items: readonly Item[], ref: string): Item | null {
  return items.find((item) => item.source_ref === ref) ?? null;
}

export function appendNote(item: Item, note: string, today: ISODate): Item {
  const line = `- ${today}: ${note.trim()}`;
  return { ...item, body: item.body === '' ? line : `${item.body}\n${line}`, updated: today };
}
