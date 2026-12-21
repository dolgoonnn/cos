/** Shipped-work log: the user's merged pull requests become done items, so the board records results as well as asks. */

import { execFileSync } from 'node:child_process';
import type { Config } from './config.ts';
import type { ISODate } from './dates.ts';
import { orgForRepo } from './github.ts';
import { isRecord, type Item, type NewItem } from './model.ts';

export interface MergedPr {
  url: string;
  title: string;
  /** `owner/repo` */
  repo: string;
  /** Local calendar date of the merge. */
  merged: ISODate;
  body: string;
}

export interface ShippedEntry {
  input: NewItem;
  merged: ISODate;
}

export interface ReleaseMark {
  /** URL of the pull request a release carried. */
  pr: string;
  released: ISODate;
}

export interface ShippedPlan {
  create: ShippedEntry[];
  releases: ReleaseMark[];
  /** Pull requests already on the board, by `pr` or `source_ref`. */
  known: number;
  unmapped: string[];
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/** The merge moment as a calendar date in the machine's time zone. */
export function localDate(iso: string): ISODate | null {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const month = String(at.getMonth() + 1).padStart(2, '0');
  const day = String(at.getDate()).padStart(2, '0');
  return `${at.getFullYear()}-${month}-${day}`;
}

/** Parses `gh search prs --merged --json url,title,repository,closedAt,body`. */
export function parseMergedPrs(data: unknown): MergedPr[] {
  if (!Array.isArray(data)) return [];
  const prs: MergedPr[] = [];
  for (const entry of data as unknown[]) {
    if (!isRecord(entry)) continue;
    const url = text(entry['url']);
    const title = text(entry['title']);
    const closedAt = text(entry['closedAt']);
    const repo = isRecord(entry['repository']) ? text(entry['repository']['nameWithOwner']) : null;
    const merged = closedAt === null ? null : localDate(closedAt);
    if (url === null || title === null || repo === null || merged === null) continue;
    prs.push({ url, title, repo, merged, body: text(entry['body']) ?? '' });
  }
  return prs;
}

/** A pull request that only moves finished work to a release branch, or merges one branch into another. */
export function isRelease(title: string): boolean {
  return /^\s*(rel|release|promote)\b/i.test(title) || /^\s*merge\b/i.test(title);
}

/** Pull request numbers a release names: in its title, or in its description when the title has none. */
export function releasedNumbers(pr: MergedPr): number[] {
  const own = Number(pr.url.split('/').pop());
  const find = (source: string): number[] => [...source.matchAll(/#(\d+)/g)].map((match) => Number(match[1]));
  const fromTitle = find(pr.title);
  const numbers = fromTitle.length > 0 ? fromTitle : find(pr.body);
  return [...new Set(numbers)].filter((number) => number !== own);
}

function onBoard(items: readonly Item[], url: string): boolean {
  return items.some((item) => item.pr === url || item.source_ref === url);
}

/** Decides what to log: one done item per merged change, and which changes a release carried. */
export function planShipped(config: Config, prs: readonly MergedPr[], items: readonly Item[]): ShippedPlan {
  const plan: ShippedPlan = { create: [], releases: [], known: 0, unmapped: [] };
  const seen = new Set<string>();
  for (const pr of prs) {
    if (seen.has(pr.url)) continue;
    seen.add(pr.url);
    if (isRelease(pr.title)) {
      for (const number of releasedNumbers(pr)) {
        plan.releases.push({ pr: `https://github.com/${pr.repo}/pull/${number}`, released: pr.merged });
      }
      continue;
    }
    const org = orgForRepo(config, pr.repo);
    if (org === null) {
      if (!plan.unmapped.includes(pr.repo)) plan.unmapped.push(pr.repo);
      continue;
    }
    if (onBoard(items, pr.url)) {
      plan.known += 1;
      continue;
    }
    plan.create.push({
      merged: pr.merged,
      input: {
        org,
        ask: pr.title,
        lane: 'mine',
        status: 'done',
        source: 'github',
        source_ref: pr.url,
        pr: pr.url,
        repo: pr.repo.split('/')[1] ?? pr.repo,
      },
    });
  }
  return plan;
}

/** The label written to an item's `version` once a release carried its pull request. */
export function releaseLabel(released: ISODate): string {
  return `released ${released}`;
}

/** Items whose pull request a release carried and that are not marked yet, with the earliest release date. */
export function releasesToMark(items: readonly Item[], releases: readonly ReleaseMark[]): Array<{ item: Item; released: ISODate }> {
  const earliest = new Map<string, ISODate>();
  for (const mark of releases) {
    const current = earliest.get(mark.pr);
    if (current === undefined || mark.released < current) earliest.set(mark.pr, mark.released);
  }
  const marks: Array<{ item: Item; released: ISODate }> = [];
  for (const item of items) {
    if (item.pr === null || item.version !== null) continue;
    const released = earliest.get(item.pr);
    if (released !== undefined) marks.push({ item, released });
  }
  return marks;
}

/** Reads the user's pull requests merged on or after `since`. Throws if `gh` fails. */
export function fetchMergedPrs(since: ISODate): MergedPr[] {
  const output = execFileSync(
    'gh',
    ['search', 'prs', '--author=@me', '--merged', `--merged-at=>=${since}`, '--limit', '300', '--json', 'url,title,repository,closedAt,body'],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  return parseMergedPrs(JSON.parse(output) as unknown);
}
