/** GitHub intake: turns issues, review requests and mentions into board items. */

import { execFileSync } from 'node:child_process';
import type { Config } from './config.ts';
import { daysBetween, type ISODate } from './dates.ts';
import { isRecord, type NewItem, type Org } from './model.ts';

export const IDLE_REVIEW_DAYS = 3;

export interface GhThread {
  url: string;
  title: string;
  author: string | null;
  /** `owner/repo` */
  repo: string;
}

export interface GhOwnPr extends GhThread {
  updated: ISODate;
  draft: boolean;
  reviewers: string[];
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function login(value: unknown): string | null {
  return isRecord(value) ? text(value['login']) : null;
}

/** Parses `gh search issues|prs --json url,title,author,repository`. */
export function parseSearch(data: unknown): GhThread[] {
  if (!Array.isArray(data)) return [];
  const threads: GhThread[] = [];
  for (const entry of data as unknown[]) {
    if (!isRecord(entry)) continue;
    const url = text(entry['url']);
    const title = text(entry['title']);
    const repository = isRecord(entry['repository']) ? text(entry['repository']['nameWithOwner']) : null;
    if (url === null || title === null || repository === null) continue;
    threads.push({ url, title, author: login(entry['author']), repo: repository });
  }
  return threads;
}

/** Parses the GraphQL search for the user's own open pull requests. */
export function parseOwnPrs(data: unknown): GhOwnPr[] {
  const nodes =
    isRecord(data) && isRecord(data['data']) && isRecord(data['data']['search'])
      ? data['data']['search']['nodes']
      : null;
  if (!Array.isArray(nodes)) return [];
  const prs: GhOwnPr[] = [];
  for (const node of nodes as unknown[]) {
    if (!isRecord(node)) continue;
    const url = text(node['url']);
    const title = text(node['title']);
    const updatedAt = text(node['updatedAt']);
    const repository = isRecord(node['repository']) ? text(node['repository']['nameWithOwner']) : null;
    if (url === null || title === null || updatedAt === null || repository === null) continue;
    const requests = isRecord(node['reviewRequests']) ? node['reviewRequests']['nodes'] : null;
    const reviewers: string[] = [];
    if (Array.isArray(requests)) {
      for (const request of requests as unknown[]) {
        const reviewer = isRecord(request) ? login(request['requestedReviewer']) : null;
        if (reviewer !== null) reviewers.push(reviewer);
      }
    }
    prs.push({
      url,
      title,
      author: null,
      repo: repository,
      updated: updatedAt.slice(0, 10),
      draft: node['isDraft'] === true,
      reviewers,
    });
  }
  return prs;
}

/** Parses `gh api notifications` into threads where the user was mentioned. */
export function parseMentions(data: unknown): GhThread[] {
  if (!Array.isArray(data)) return [];
  const threads: GhThread[] = [];
  for (const entry of data as unknown[]) {
    if (!isRecord(entry) || entry['reason'] !== 'mention') continue;
    const subject = isRecord(entry['subject']) ? entry['subject'] : null;
    const repository = isRecord(entry['repository']) ? text(entry['repository']['full_name']) : null;
    const apiUrl = subject === null ? null : text(subject['url']);
    const title = subject === null ? null : text(subject['title']);
    if (apiUrl === null || title === null || repository === null) continue;
    threads.push({ url: apiToHtmlUrl(apiUrl), title, author: null, repo: repository });
  }
  return threads;
}

export function apiToHtmlUrl(apiUrl: string): string {
  return apiUrl.replace('https://api.github.com/repos/', 'https://github.com/').replace('/pulls/', '/pull/');
}

export function orgForRepo(config: Config, repo: string): Org | null {
  const owner = repo.split('/')[0]?.toLowerCase() ?? '';
  return config.github_owners[owner] ?? null;
}

function isMe(config: Config, author: string | null): boolean {
  return author !== null && config.github_login !== null && author.toLowerCase() === config.github_login.toLowerCase();
}

function shortRepo(repo: string): string {
  return repo.split('/')[1] ?? repo;
}

/** An issue assigned to the user. Null when the repo's owner is not mapped to an org. */
export function issueToItem(config: Config, issue: GhThread): NewItem | null {
  const org = orgForRepo(config, issue.repo);
  if (org === null) return null;
  const mine = isMe(config, issue.author);
  return {
    org,
    ask: issue.title,
    lane: mine ? 'mine' : 'request',
    kind: 'build',
    requester: mine ? null : issue.author,
    source: 'github',
    source_ref: issue.url,
    repo: shortRepo(issue.repo),
  };
}

/** A pull request waiting on the user's review. */
export function reviewToItem(config: Config, pr: GhThread): NewItem | null {
  const org = orgForRepo(config, pr.repo);
  if (org === null) return null;
  return {
    org,
    ask: `Review: ${pr.title}`,
    lane: 'request',
    kind: 'review',
    requester: pr.author,
    source: 'github',
    source_ref: pr.url,
    repo: shortRepo(pr.repo),
    pr: pr.url,
  };
}

/** A thread where the user was mentioned and probably owes an answer. */
export function mentionToItem(config: Config, thread: GhThread): NewItem | null {
  const org = orgForRepo(config, thread.repo);
  if (org === null) return null;
  return {
    org,
    ask: `Mentioned: ${thread.title}`,
    lane: 'request',
    kind: 'answer',
    source: 'github',
    source_ref: thread.url,
    repo: shortRepo(thread.repo),
  };
}

/**
 * The user's own pull request sitting with a reviewer: a chase proposal.
 * It lands in the inbox with the reviewer pre-filled; triage confirms it.
 */
export function idleReviewToItem(config: Config, pr: GhOwnPr, today: ISODate): NewItem | null {
  const org = orgForRepo(config, pr.repo);
  const reviewer = pr.reviewers[0];
  if (org === null || reviewer === undefined || pr.draft) return null;
  if (daysBetween(pr.updated, today) < IDLE_REVIEW_DAYS) return null;
  return {
    org,
    ask: `Waiting on review from ${pr.reviewers.join(', ')}: ${pr.title}`,
    lane: 'mine',
    kind: 'review',
    decision: 'delegate',
    waiting_on: reviewer,
    follow_up: today,
    source: 'github',
    source_ref: `${pr.url}#review-request`,
    repo: shortRepo(pr.repo),
    pr: pr.url,
  };
}

export interface GithubCandidates {
  items: NewItem[];
  /** Threads skipped because their owner is not mapped in config.yaml. */
  unmapped: string[];
}

export function buildCandidates(
  config: Config,
  today: ISODate,
  issues: readonly GhThread[],
  reviews: readonly GhThread[],
  mentions: readonly GhThread[],
  ownPrs: readonly GhOwnPr[],
): GithubCandidates {
  const result: GithubCandidates = { items: [], unmapped: [] };
  const seen = new Set<string>();
  const add = (repo: string, item: NewItem | null, mapped: boolean): void => {
    if (!mapped) {
      if (!result.unmapped.includes(repo)) result.unmapped.push(repo);
      return;
    }
    const ref = item?.source_ref;
    if (item === null || ref === null || ref === undefined || seen.has(ref)) return;
    seen.add(ref);
    result.items.push(item);
  };
  for (const issue of issues) add(issue.repo, issueToItem(config, issue), orgForRepo(config, issue.repo) !== null);
  for (const pr of reviews) add(pr.repo, reviewToItem(config, pr), orgForRepo(config, pr.repo) !== null);
  for (const thread of mentions) add(thread.repo, mentionToItem(config, thread), orgForRepo(config, thread.repo) !== null);
  for (const pr of ownPrs) add(pr.repo, idleReviewToItem(config, pr, today), orgForRepo(config, pr.repo) !== null);
  return result;
}

const OWN_PRS_QUERY = `query {
  search(query: "is:pr is:open author:@me archived:false", type: ISSUE, first: 100) {
    nodes {
      ... on PullRequest {
        url title updatedAt isDraft
        repository { nameWithOwner }
        reviewRequests(first: 10) { nodes { requestedReviewer { ... on User { login } } } }
      }
    }
  }
}`;

function gh(args: string[]): unknown {
  const output = execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  return JSON.parse(output) as unknown;
}

/** Reads everything GitHub intake needs. Throws if `gh` fails, so the caller records the failure. */
export function fetchCandidates(config: Config, today: ISODate): GithubCandidates {
  const fields = 'url,title,author,repository';
  const issues = parseSearch(gh(['search', 'issues', '--assignee=@me', '--state=open', '--limit', '200', '--json', fields]));
  const reviews = parseSearch(gh(['search', 'prs', '--review-requested=@me', '--state=open', '--limit', '200', '--json', fields]));
  const mentions = parseMentions(gh(['api', 'notifications?per_page=100']));
  const ownPrs = parseOwnPrs(gh(['api', 'graphql', '-f', `query=${OWN_PRS_QUERY}`]));
  return buildCandidates(config, today, issues, reviews, mentions, ownPrs);
}
