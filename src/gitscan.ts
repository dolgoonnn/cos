/** Local git scan: work that exists only on this machine. Reads only, never changes a repo. */

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { addDays, type ISODate } from './dates.ts';
import type { Item } from './model.ts';

export interface WorktreeRef {
  path: string;
  /** Null for a detached HEAD. */
  branch: string | null;
}

export interface WorktreeLeftover {
  repo: string;
  path: string;
  branch: string;
  /** Files with uncommitted changes. */
  dirty: number;
  /** Commits not on the remote. */
  unpushed: number;
  /** The branch is already contained in the default branch. */
  merged: boolean;
  pushed: boolean;
  /** Board item that owns this worktree, if any. */
  item: string | null;
}

export interface TagLeftover {
  repo: string;
  tag: string;
  date: ISODate;
  item: string | null;
}

export interface GitScan {
  repos: number;
  worktrees: WorktreeLeftover[];
  tags: TagLeftover[];
}

/** Parses `git worktree list --porcelain`. */
export function parseWorktrees(output: string): WorktreeRef[] {
  const refs: WorktreeRef[] = [];
  let path: string | null = null;
  let branch: string | null = null;
  const flush = (): void => {
    if (path !== null) refs.push({ path, branch });
    path = null;
    branch = null;
  };
  for (const line of output.split('\n')) {
    if (line.startsWith('worktree ')) {
      flush();
      path = line.slice('worktree '.length);
    } else if (line.startsWith('branch ')) {
      branch = line.slice('branch '.length).replace('refs/heads/', '');
    }
  }
  flush();
  return refs;
}

/** Parses `git for-each-ref refs/tags` lines of the form `date<TAB>tag<TAB>who`. */
export function parseTags(output: string, since: ISODate, author: string): { tag: string; date: ISODate }[] {
  const wanted = author.toLowerCase();
  const tags: { tag: string; date: ISODate }[] = [];
  for (const line of output.split('\n')) {
    const [date, tag, who] = line.split('\t');
    if (date === undefined || tag === undefined || who === undefined) continue;
    if (date >= since && who.toLowerCase().includes(wanted)) tags.push({ tag, date });
  }
  return tags;
}

/** Links a worktree to the board item that names it by path, folder name or branch. */
export function ownerOfWorktree(items: readonly Item[], path: string, branch: string): string | null {
  const folder = basename(path);
  const owner = items.find(
    (item) => item.worktree !== null && (item.worktree === path || item.worktree === folder || item.worktree === branch),
  );
  return owner?.id ?? null;
}

export function ownerOfTag(items: readonly Item[], repo: string, tag: string): string | null {
  return items.find((item) => item.kind === 'release' && item.repo === repo && item.version === tag)?.id ?? null;
}

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

/** Main checkouts under `root` that have commits by `author` since `since`. */
export function discoverRepos(root: string, author: string, since: ISODate): string[] {
  let found: string;
  try {
    found = execFileSync(
      'find',
      [root, '-maxdepth', '4', '-name', '.git', '-not', '-path', '*/node_modules/*'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 16 * 1024 * 1024 },
    );
  } catch {
    return [];
  }
  const mains = new Set<string>();
  for (const entry of found.split('\n')) {
    if (entry === '') continue;
    const checkout = dirname(entry);
    const common = git(checkout, ['rev-parse', '--git-common-dir']);
    if (common === null) continue;
    mains.add(dirname(resolve(checkout, common)));
  }
  return [...mains].sort().filter((repo) => {
    if (!existsSync(repo)) return false;
    const recent = git(repo, ['log', '--all', `--since=${since}`, `--author=${author}`, '--max-count=1', '--format=%h']);
    return recent !== null && recent !== '';
  });
}

function scanRepo(repo: string, items: readonly Item[], author: string, since: ISODate): Pick<GitScan, 'worktrees' | 'tags'> {
  const name = basename(repo);
  const head = git(repo, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  const defaultBranch = head === null ? 'main' : head.replace('origin/', '');
  const base = `origin/${defaultBranch}`;
  const worktrees: WorktreeLeftover[] = [];

  for (const ref of parseWorktrees(git(repo, ['worktree', 'list', '--porcelain']) ?? '')) {
    if (ref.branch === null || ref.branch === defaultBranch || !existsSync(ref.path)) continue;
    const status = git(ref.path, ['status', '--porcelain']) ?? '';
    const dirty = status === '' ? 0 : status.split('\n').length;
    const merged = git(repo, ['merge-base', '--is-ancestor', ref.branch, base]) !== null;
    const upstream = git(ref.path, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
    const range = upstream === null ? `${base}..${ref.branch}` : `${upstream}..${ref.branch}`;
    const unpushed = merged ? 0 : Number(git(repo, ['rev-list', '--count', range]) ?? '0');
    if (dirty === 0 && unpushed === 0 && !merged && upstream !== null) continue;
    worktrees.push({
      repo: name,
      path: ref.path,
      branch: ref.branch,
      dirty,
      unpushed,
      merged,
      pushed: upstream !== null,
      item: ownerOfWorktree(items, ref.path, ref.branch),
    });
  }

  const tagLines =
    git(repo, ['for-each-ref', 'refs/tags', '--format=%(creatordate:short)%09%(refname:short)%09%(taggername)%(authorname)']) ?? '';
  const tags = parseTags(tagLines, since, author).map((tag) => ({
    repo: name,
    tag: tag.tag,
    date: tag.date,
    item: ownerOfTag(items, name, tag.tag),
  }));
  return { worktrees, tags };
}

export function scanGit(root: string, author: string, days: number, today: ISODate, items: readonly Item[]): GitScan {
  const since = addDays(today, -days);
  const repos = discoverRepos(root, author, since);
  const scan: GitScan = { repos: repos.length, worktrees: [], tags: [] };
  for (const repo of repos) {
    const part = scanRepo(repo, items, author, since);
    scan.worktrees.push(...part.worktrees);
    scan.tags.push(...part.tags);
  }
  return scan;
}

export interface GitScanSummary {
  repos: number;
  dirty: number;
  unpushed: number;
  merged: number;
  unowned: number;
  untracked_tags: number;
}

export function summarizeScan(scan: GitScan): GitScanSummary {
  const live = scan.worktrees.filter((worktree) => !worktree.merged || worktree.dirty > 0);
  return {
    repos: scan.repos,
    dirty: scan.worktrees.filter((worktree) => worktree.dirty > 0).length,
    unpushed: scan.worktrees.filter((worktree) => worktree.unpushed > 0).length,
    merged: scan.worktrees.filter((worktree) => worktree.merged && worktree.dirty === 0).length,
    unowned: live.filter((worktree) => worktree.item === null).length,
    untracked_tags: scan.tags.filter((tag) => tag.item === null).length,
  };
}
