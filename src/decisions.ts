/** The decisions queue: every question waiting on the user, each with a recommendation, in one list. */

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { addWorkingDays, isISODate, type ISODate } from './dates.ts';
import { CosError, ORGS, isOneOf, isRecord, type Org } from './model.ts';

export const QUESTION_STATES = ['open', 'answered', 'dropped'] as const;
export type QuestionState = (typeof QUESTION_STATES)[number];

/** An open question may wait this many working days before it must be decided or dropped. */
export const QUESTION_MAX_WORKING_DAYS = 5;

export interface Question {
  id: string;
  org: Org;
  question: string;
  /** Always present: a question without a recommendation is not ready to be asked. */
  recommendation: string;
  options: string[];
  /** The session that asked, as the registry names it. */
  session: string | null;
  /** The board item it belongs to. */
  item: string | null;
  status: QuestionState;
  /** The user's answer, or the reason it was dropped. */
  answer: string | null;
  asked: ISODate;
  answered: ISODate | null;
}

export interface NewQuestion {
  org: Org;
  question: string;
  recommendation: string;
  options?: string[];
  session?: string | null;
  item?: string | null;
}

function invalid(field: string, detail: string): CosError {
  return new CosError('invalid-decision', `Field "${field}" ${detail}`);
}

function oneLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function text(data: Record<string, unknown>, field: string): string {
  const value = data[field];
  if (typeof value !== 'string' || value.trim() === '') throw invalid(field, 'must be a non-empty string');
  return oneLine(value);
}

function optionalText(data: Record<string, unknown>, field: string): string | null {
  const value = data[field];
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw invalid(field, 'must be a string');
  return oneLine(value);
}

export function buildQuestion(id: string, input: NewQuestion, today: ISODate): Question {
  if (oneLine(input.question) === '') throw invalid('question', 'must be a non-empty string');
  if (oneLine(input.recommendation) === '') throw invalid('recommendation', 'must be a non-empty string');
  return {
    id,
    org: input.org,
    question: oneLine(input.question),
    recommendation: oneLine(input.recommendation),
    options: (input.options ?? []).map(oneLine).filter((option) => option !== ''),
    session: input.session ?? null,
    item: input.item ?? null,
    status: 'open',
    answer: null,
    asked: today,
    answered: null,
  };
}

export function parseQuestion(front: unknown): Question {
  if (!isRecord(front)) throw new CosError('invalid-decision', 'Frontmatter is not a mapping');
  if (front['type'] !== 'cos-decision') throw invalid('type', 'must be "cos-decision"');
  const org = front['org'];
  if (!isOneOf(ORGS, org)) throw invalid('org', `must be one of: ${ORGS.join(', ')}`);
  const status = front['status'];
  if (!isOneOf(QUESTION_STATES, status)) throw invalid('status', `must be one of: ${QUESTION_STATES.join(', ')}`);
  const asked = front['asked'];
  if (!isISODate(asked)) throw invalid('asked', 'must be a YYYY-MM-DD date');
  const answered = front['answered'];
  if (answered !== undefined && answered !== null && !isISODate(answered)) throw invalid('answered', 'must be a YYYY-MM-DD date');
  const options = front['options'];
  return {
    id: text(front, 'id'),
    org,
    question: text(front, 'question'),
    recommendation: text(front, 'recommendation'),
    options: Array.isArray(options) ? options.filter((option: unknown): option is string => typeof option === 'string') : [],
    session: optionalText(front, 'session'),
    item: optionalText(front, 'item'),
    status,
    answer: optionalText(front, 'answer'),
    asked,
    answered: answered ?? null,
  };
}

export function renderQuestionFile(entry: Question): string {
  const front: Record<string, string | string[]> = {
    type: 'cos-decision',
    id: entry.id,
    org: entry.org,
    status: entry.status,
    question: entry.question,
    recommendation: entry.recommendation,
  };
  if (entry.options.length > 0) front['options'] = entry.options;
  if (entry.session !== null) front['session'] = entry.session;
  if (entry.item !== null) front['item'] = entry.item;
  front['asked'] = entry.asked;
  if (entry.answer !== null) front['answer'] = entry.answer;
  if (entry.answered !== null) front['answered'] = entry.answered;
  return `---\n${stringify(front, { lineWidth: 0 }).trimEnd()}\n---\n`;
}

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---/;

export function parseQuestionFile(content: string): Question {
  const match = FRONTMATTER_RE.exec(content);
  if (match === null) throw new CosError('invalid-decision', 'File has no frontmatter block');
  return parseQuestion(parse(match[1] ?? '') as unknown);
}

function key(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** The open question that already asks this, so collecting twice adds nothing. */
export function findOpenDuplicate(list: readonly Question[], question: string, session: string | null): Question | null {
  const wanted = key(question);
  return list.find((entry) => entry.status === 'open' && entry.session === session && key(entry.question) === wanted) ?? null;
}

/** Waited too long: it is shown first and must be decided or dropped. */
export function isForcedQuestion(entry: Question, today: ISODate): boolean {
  return entry.status === 'open' && addWorkingDays(entry.asked, QUESTION_MAX_WORKING_DAYS) <= today;
}

/** Open questions in the order they should be answered: overdue first, then per org, oldest first. */
export function queue(list: readonly Question[], today: ISODate): Question[] {
  return list
    .filter((entry) => entry.status === 'open')
    .sort(
      (a, b) =>
        Number(isForcedQuestion(b, today)) - Number(isForcedQuestion(a, today)) ||
        ORGS.indexOf(a.org) - ORGS.indexOf(b.org) ||
        (a.session ?? '').localeCompare(b.session ?? '') ||
        a.id.localeCompare(b.id),
    );
}

export function closeQuestion(entry: Question, status: 'answered' | 'dropped', answer: string, today: ISODate): Question {
  if (entry.status !== 'open') throw new CosError('already-closed', `${entry.id} is already ${entry.status}`);
  if (oneLine(answer) === '') throw new CosError('usage', 'An answer or a reason is needed');
  return { ...entry, status, answer: oneLine(answer), answered: today };
}

export interface QuestionProblem {
  file: string;
  message: string;
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && 'code' in error;
}

export class QuestionStore {
  readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
  }

  private path(id: string): string {
    return join(this.dir, `${id}.md`);
  }

  load(): { questions: Question[]; problems: QuestionProblem[] } {
    const result: { questions: Question[]; problems: QuestionProblem[] } = { questions: [], problems: [] };
    if (!existsSync(this.dir)) return result;
    for (const file of readdirSync(this.dir).sort()) {
      if (!file.endsWith('.md')) continue;
      try {
        const entry = parseQuestionFile(readFileSync(join(this.dir, file), 'utf8'));
        if (`${entry.id}.md` !== file) throw new CosError('invalid-decision', `id "${entry.id}" does not match the file name`);
        result.questions.push(entry);
      } catch (error) {
        result.problems.push({ file, message: error instanceof Error ? error.message : String(error) });
      }
    }
    return result;
  }

  save(entry: Question): void {
    const path = this.path(entry.id);
    if (!existsSync(path)) throw new CosError('not-found', `No decision ${entry.id}`);
    const temp = `${path}.${process.pid}.tmp`;
    writeFileSync(temp, renderQuestionFile(entry));
    renameSync(temp, path);
  }

  /** Stores a new question under the next free id for `today`; the file is created exclusively. */
  create(today: ISODate, input: NewQuestion): Question {
    mkdirSync(this.dir, { recursive: true });
    const prefix = `dec-${today}-`;
    const taken = readdirSync(this.dir).filter((file) => file.startsWith(prefix)).length;
    for (let counter = taken + 1; counter < taken + 1000; counter += 1) {
      const entry = buildQuestion(`${prefix}${String(counter).padStart(3, '0')}`, input, today);
      try {
        writeFileSync(this.path(entry.id), renderQuestionFile(entry), { flag: 'wx' });
        return entry;
      } catch (error) {
        if (isNodeError(error) && error.code === 'EEXIST') continue;
        throw error;
      }
    }
    throw new CosError('id-exhausted', `Could not allocate a decision id for ${today}`);
  }
}
