import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseConfig } from '../src/config.ts';
import { mapMessage, nextCursor, parseCursor } from '../src/discord.ts';
import { ownerOfTag, ownerOfWorktree, parseTags, parseWorktrees, summarizeScan, type WorktreeLeftover } from '../src/gitscan.ts';
import { apiToHtmlUrl, buildCandidates, idleReviewToItem, issueToItem, orgForRepo, parseMentions, parseOwnPrs, parseSearch, reviewToItem } from '../src/github.ts';
import { TODAY, make } from './helpers.ts';

const config = parseConfig({
  me: { github: 'octo-me', discord_id: '111' },
  github_owners: { 'markets-org': 'cmm', 'Shop-Org': 'dreamon', 'octo-me': 'personal' },
  discord: { guild_id: '900', channels: [{ id: '5', name: 'dev' }] },
});

test('gh search output is parsed and junk is skipped', () => {
  const threads = parseSearch([
    { url: 'https://github.com/markets-org/app/issues/1', title: 'Fix bonds', author: { login: 'alex-pm' }, repository: { nameWithOwner: 'markets-org/app' } },
    { url: 'u', title: 't' },
    'junk',
  ]);
  assert.deepEqual(threads, [{ url: 'https://github.com/markets-org/app/issues/1', title: 'Fix bonds', author: 'alex-pm', repo: 'markets-org/app' }]);
  assert.deepEqual(parseSearch({}), []);
});

test('repos map to orgs through their owner', () => {
  assert.equal(orgForRepo(config, 'Shop-Org/core'), 'dreamon');
  assert.equal(orgForRepo(config, 'someone/else'), null);
});

test('an assigned issue is a request unless you opened it yourself', () => {
  const theirs = issueToItem(config, { url: 'u1', title: 'Fix bonds', author: 'alex-pm', repo: 'markets-org/app' });
  assert.equal(theirs?.lane, 'request');
  assert.equal(theirs?.requester, 'alex-pm');
  assert.equal(theirs?.org, 'cmm');
  assert.equal(theirs?.repo, 'app');
  const mine = issueToItem(config, { url: 'u2', title: 'Refactor', author: 'Octo-Me', repo: 'octo-me/x' });
  assert.equal(mine?.lane, 'mine');
  assert.equal(mine?.requester, null);
  assert.equal(issueToItem(config, { url: 'u3', title: 't', author: null, repo: 'other/x' }), null);
});

test('a review request becomes a review item', () => {
  const item = reviewToItem(config, { url: 'pr1', title: 'Add cart', author: 'sam-gh', repo: 'Shop-Org/help' });
  assert.equal(item?.kind, 'review');
  assert.equal(item?.ask, 'Review: Add cart');
  assert.equal(item?.pr, 'pr1');
  assert.equal(reviewToItem(config, { url: 'x', title: 't', author: null, repo: 'other/x' }), null);
});

test('your own PR idle with a reviewer becomes a chase proposal', () => {
  const pr = { url: 'pr2', title: 'Alerts', author: null, repo: 'markets-org/app', updated: '2026-12-12', draft: false, reviewers: ['lee-gh'] };
  const item = idleReviewToItem(config, pr, TODAY);
  assert.equal(item?.waiting_on, 'lee-gh');
  assert.equal(item?.decision, 'delegate');
  assert.equal(item?.source_ref, 'pr2#review-request');
  assert.equal(item?.status, undefined); // lands in the inbox for triage to confirm
  assert.equal(idleReviewToItem(config, { ...pr, updated: '2026-12-15' }, TODAY), null); // too fresh
  assert.equal(idleReviewToItem(config, { ...pr, draft: true }, TODAY), null);
  assert.equal(idleReviewToItem(config, { ...pr, reviewers: [] }, TODAY), null);
  assert.equal(idleReviewToItem(config, { ...pr, repo: 'other/x' }, TODAY), null);
});

test('GraphQL and notification payloads are parsed', () => {
  const prs = parseOwnPrs({ data: { search: { nodes: [
    { url: 'p', title: 'T', updatedAt: '2026-12-10T08:00:00Z', isDraft: false, repository: { nameWithOwner: 'a/b' }, reviewRequests: { nodes: [{ requestedReviewer: { login: 'x' } }, { requestedReviewer: {} }] } },
    { url: 'q' },
    {},
  ] } } });
  assert.deepEqual(prs, [{ url: 'p', title: 'T', author: null, repo: 'a/b', updated: '2026-12-10', draft: false, reviewers: ['x'] }]);
  assert.deepEqual(parseOwnPrs({}), []);
  const mentions = parseMentions([
    { reason: 'mention', subject: { title: 'Q?', url: 'https://api.github.com/repos/a/b/pulls/7' }, repository: { full_name: 'a/b' } },
    { reason: 'subscribed', subject: { title: 'x', url: 'y' }, repository: { full_name: 'a/b' } },
    { reason: 'mention' },
  ]);
  assert.deepEqual(mentions, [{ url: 'https://github.com/a/b/pull/7', title: 'Q?', author: null, repo: 'a/b' }]);
  assert.deepEqual(parseMentions(null), []);
  assert.equal(apiToHtmlUrl('https://api.github.com/repos/a/b/issues/3'), 'https://github.com/a/b/issues/3');
});

test('candidates are de-duplicated and unmapped repos are reported', () => {
  const issue = { url: 'same', title: 'A', author: 'x', repo: 'markets-org/app' };
  const result = buildCandidates(
    config,
    TODAY,
    [issue, { url: 'z', title: 'Z', author: 'x', repo: 'stranger/repo' }],
    [{ url: 'r', title: 'R', author: 'y', repo: 'Shop-Org/help' }],
    [{ url: 'same', title: 'A', author: null, repo: 'markets-org/app' }, { url: 'm', title: 'M', author: null, repo: 'stranger/repo' }],
    [{ url: 'own', title: 'O', author: null, repo: 'markets-org/app', updated: '2026-12-01', draft: false, reviewers: ['g'] }],
  );
  assert.deepEqual(result.items.map((item) => item.source_ref), ['same', 'r', 'own#review-request']);
  assert.deepEqual(result.unmapped, ['stranger/repo']);
});

test('worktree and tag listings are parsed', () => {
  const refs = parseWorktrees('worktree /p/main\nHEAD abc\nbranch refs/heads/main\n\nworktree /p/wt-a\nHEAD def\nbranch refs/heads/feat/a\n\nworktree /p/wt-b\nHEAD 123\ndetached\n');
  assert.deepEqual(refs, [{ path: '/p/main', branch: 'main' }, { path: '/p/wt-a', branch: 'feat/a' }, { path: '/p/wt-b', branch: null }]);
  assert.deepEqual(parseWorktrees(''), []);
  const tags = parseTags('2026-12-14\tv1.5.11\tocto-me\n2026-10-01\tv1.0.0\tocto-me\n2026-12-14\tv9\tsomeone\nbad line', '2026-11-16', 'Octo-Me');
  assert.deepEqual(tags, [{ tag: 'v1.5.11', date: '2026-12-14' }]);
});

test('leftovers are linked to the items that own them', () => {
  const build = make({ worktree: 'app-wt-alerts' });
  const release = make({ kind: 'release', repo: 'platform', version: 'v1.5.11' });
  assert.equal(ownerOfWorktree([build], '/Users/x/projects/app-wt-alerts', 'feat/alerts'), build.id);
  assert.equal(ownerOfWorktree([make({ worktree: 'feat/alerts' })], '/p/other', 'feat/alerts') !== null, true);
  assert.equal(ownerOfWorktree([build], '/p/unknown', 'x'), null);
  assert.equal(ownerOfTag([release], 'platform', 'v1.5.11'), release.id);
  assert.equal(ownerOfTag([release], 'platform', 'v1.5.12'), null);
  const wt = (extra: Partial<WorktreeLeftover>): WorktreeLeftover => ({ repo: 'r', path: '/p', branch: 'b', dirty: 0, unpushed: 0, merged: false, pushed: true, item: null, ...extra });
  const summary = summarizeScan({
    repos: 2,
    worktrees: [wt({ dirty: 3 }), wt({ unpushed: 2, item: 'cos-1' }), wt({ merged: true }), wt({ merged: true, dirty: 1 })],
    tags: [{ repo: 'r', tag: 'v1', date: TODAY, item: null }, { repo: 'r', tag: 'v2', date: TODAY, item: 'cos-2' }],
  });
  assert.deepEqual(summary, { repos: 2, dirty: 2, unpushed: 1, merged: 1, unowned: 2, untracked_tags: 1 });
});

test('Discord messages are mapped without bots, and flag mentions of you', () => {
  const channel = { id: '5', name: 'dev' };
  const message = mapMessage(
    { id: '1001', author: { id: '222', username: 'sam', global_name: 'Sam' }, content: 'deploy хийх үү?', timestamp: '2026-12-16T03:00:00Z', mentions: [{ id: '111' }], message_reference: { message_id: '9' } },
    channel,
    '900',
    '111',
  );
  assert.deepEqual(message, { id: '1001', channel: 'dev', author: 'Sam', author_id: '222', from_me: false, mentions_me: true, is_reply: true, timestamp: '2026-12-16T03:00:00Z', content: 'deploy хийх үү?', link: 'https://discord.com/channels/900/5/1001' });
  const mine = mapMessage({ id: '1002', author: { id: '111', username: 'me' }, content: 'x', timestamp: 't' }, channel, null, '111');
  assert.equal(mine?.from_me, true);
  assert.equal(mine?.mentions_me, false);
  assert.equal(mine?.author, 'me');
  assert.equal(mine?.link, 'https://discord.com/channels/@me/5/1002');
  assert.equal(mapMessage({ id: '1', author: { id: '2' }, mention_everyone: true }, channel, null, null)?.mentions_me, true);
  assert.equal(mapMessage({ id: '1003', author: { id: '3', bot: true } }, channel, null, null), null);
  assert.equal(mapMessage({ author: { id: '3' } }, channel, null, null), null);
  assert.equal(mapMessage('junk', channel, null, null), null);
});

test('the Discord cursor only moves forward, comparing ids as numbers', () => {
  assert.deepEqual(parseCursor('{"5":"1001","6":"abc","7":5}'), { '5': '1001' });
  assert.deepEqual(parseCursor(null), {});
  assert.deepEqual(parseCursor('not json'), {});
  assert.deepEqual(parseCursor('[1]'), {});
  const next = nextCursor({ '5': '999' }, { '5': ['1000', '99', '10001'], '6': [], '7': ['42'] });
  assert.deepEqual(next, { '5': '10001', '7': '42' });
  assert.deepEqual(nextCursor({ '5': '2000' }, { '5': ['1500'] }), { '5': '2000' });
});
