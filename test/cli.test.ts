import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');

function workspace(today = '2026-12-16') {
  const root = mkdtempSync(join(tmpdir(), 'cos-cli-'));
  const home = join(root, 'vault');
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'people.yaml'), '- name: Sam\n  org: dreamon\n- name: Alex\n  org: cmm\n');
  writeFileSync(join(home, 'recurring.yaml'), '- id: one-on-one\n  title: "1:1 with Sam"\n  org: dreamon\n  cadence: weekly\n  day: wed\n  person: Sam\n');
  const env = { ...process.env, COS_HOME: home, COS_STATE: join(root, 'state'), COS_TODAY: today };
  const run = (...args: string[]) => {
    const result = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', CLI, ...args], { env, encoding: 'utf8' });
    return { code: result.status, out: result.stdout.trim(), err: result.stderr.trim() };
  };
  const json = (...args: string[]): unknown => JSON.parse(run(...args, '--json').out);
  return { home, run, json, env };
}

function id(value: unknown): string {
  assert.ok(typeof value === 'object' && value !== null && 'id' in value && typeof value.id === 'string');
  return value.id;
}

test('capture, triage, work and finish an item', () => {
  const { run, json, home } = workspace();
  const created = id(json('add', 'Fix bond prices', '--org', 'cmm', '--requester', 'Alex', '--ref', 'https://slack/1'));
  assert.match(readFileSync(join(home, 'items', `${created}.md`), 'utf8'), /lane: request/);
  assert.match(run('list', '--triage').out, /Fix bond prices/);
  assert.equal(run('move', created, 'doing').code, 1);
  assert.equal(run('move', created, 'ready', '--decision', 'do').code, 0);
  assert.equal(run('move', created, 'doing', '--repo', 'markets-app', '--worktree', 'app-wt-bonds').code, 0);
  assert.equal(run('move', created, 'review', '--pr', 'https://github.com/x/y/pull/1').code, 0);
  const shown = run('show', created).out;
  assert.match(shown, /review/);
  assert.match(shown, /source: manual {2}https:\/\/slack\/1/);
  assert.match(shown, /decision: do/);
  assert.match(shown, /repo: markets-app {2}app-wt-bonds/);
  assert.match(shown, /pr: https:\/\/github.com\/x\/y\/pull\/1/);
  assert.equal(run('move', created, 'done', '--note', 'merged').code, 0);
  assert.equal(run('list').out, 'Nothing');
  assert.match(run('list', '--status', 'done', '--org', 'cmm', '--kind', 'build').out, /Fix bond prices/);
});

test('the same source is not captured twice while open', () => {
  const { json, run } = workspace();
  const first = json('add', 'Deploy staging', '--org', 'dreamon', '--ref', 'https://discord/9');
  const second = json('add', 'Any update?', '--org', 'dreamon', '--ref', 'https://discord/9');
  assert.equal(id(second), id(first));
  assert.match(run('show', id(first)).out, /Seen again: Any update\?/);
});

test('the three-item limit and the block lock are enforced', () => {
  const { run, json } = workspace();
  const ids = [1, 2, 3, 4].map((n) => id(json('add', `Task ${n}`, '--org', 'cmm', '--status', 'ready')));
  for (const item of ids.slice(0, 3)) assert.equal(run('move', item, 'doing').code, 0);
  const refused = run('move', ids[3]!, 'doing');
  assert.equal(refused.code, 1);
  assert.match(refused.err, /already has 3 items in progress/);
  assert.equal(run('set', ids[3]!, '--class', 'expedite').code, 0);
  assert.equal(run('move', ids[3]!, 'doing').code, 0);

  assert.equal(run('block', 'open', 'cmm').code, 0);
  assert.match(run('block', 'open', 'dreamon').err, /cmm block is open/);
  const other = id(json('add', 'Dreamon thing', '--org', 'dreamon', '--status', 'ready'));
  assert.match(run('move', other, 'doing').err, /cmm block is open/);
  assert.match(run('block', 'status').out, /cmm block open/);
  assert.equal(run('block', 'close').code, 0);
  assert.equal(run('move', other, 'doing').code, 0);
  assert.equal(run('block', 'status').out, 'No block open');
});

test('chasing: add, list, nudge by person, stop at three', () => {
  const { run, json } = workspace();
  assert.match(run('chase', 'add', 'Jo: API docs', '--org', 'dreamon').err, /not in the people list/);
  assert.equal(run('people', 'add', 'Jo', '--org', 'dreamon', '--channel', 'discord', '--alias', 'jo-gh').code, 0);
  assert.match(run('people', 'add', 'jo', '--org', 'dreamon').err, /already in the list/);
  assert.match(run('people').out, /Jo  dreamon  discord/);
  const first = id(json('chase', 'add', 'jo-gh: API docs', '--org', 'dreamon', '--by', '2026-12-16'));
  json('chase', 'add', 'Jo: staging access', '--org', 'dreamon', '--by', '2026-12-16');
  json('chase', 'add', 'Alex: unpaid invoice', '--org', 'personal', '--stream', 'finance', '--by', '2026-12-20');
  const list = run('chase').out;
  assert.match(list, /Jo — 2 waiting, 2 to chase/);
  assert.match(list, /Alex — 1 waiting, 0 to chase/);
  assert.match(run('chase', 'mark', 'Jo').out, /2 item\(s\) chased, next follow up 2026-12-18/);
  assert.match(run('chase', 'mark', 'Jo').out, /nothing due for a chase today/);
  assert.match(run('chase', 'mark', first).out, /chased 2x/);
  assert.match(run('chase', 'mark', first).out, /chased 3x/);
  assert.match(run('chase', 'mark', first).err, /Call them, give it to someone else, or take it back/);
  assert.equal(run('move', first, 'done').code, 0);
  assert.equal(run('chase', 'add', 'no colon here', '--org', 'cmm').code, 2);
});

test('gm creates due duties, expires stale items and reports health', () => {
  const { run, json, env } = workspace('2026-12-10');
  const stale = id(json('add', 'Old idea', '--org', 'personal', '--stream', 'projects'));
  const request = id(json('add', 'Old request', '--org', 'cmm', '--requester', 'Alex'));
  run('cursor', 'ok', 'github', '--count', '4');
  run('cursor', 'fail', 'slack', 'sign-in expired');
  env.COS_TODAY = '2026-12-16';
  const gm = run('gm').out;
  assert.match(gm, /github ok \(4 new\) · clickup NOT READ YET · slack FAILED: sign-in expired/);
  assert.match(gm, /DUTIES\n.*1:1 with Sam/);
  assert.match(gm, /REQUESTS OVER 5 DAYS OLD[^\n]*\n.*Old request/);
  assert.match(gm, /EXPIRED FROM YOUR INBOX[^\n]*\n.*Old idea/);
  assert.match(run('show', stale).out, /dropped/);
  assert.match(run('show', request).out, /inbox/);
  assert.match(run('list', '--triage').out, /^OVERDUE .*Old request/);
  assert.equal(run('duties').out, 'No duties due'); // not created twice
  assert.equal(run('age').out.includes('Old request'), true);
  assert.equal(run('move', stale, 'inbox').code, 0);
  assert.equal(run('cursor', 'get', 'slack').out, '');
  assert.match(run('health').out, /slack FAILED/);
});

test('usage errors exit with 2 and say what is missing', () => {
  const { run } = workspace();
  assert.equal(run('add', 'x').code, 2);
  assert.equal(run('nonsense').code, 2);
  assert.equal(run('add', 'x', '--org', 'acme').code, 1);
  assert.equal(run('add', 'x', '--org', 'cmm', '--due', 'tomorrow').code, 1);
  assert.equal(run('add', 'x', '--org', 'cmm', '--stream', 'finance').code, 1);
  assert.equal(run('show', 'cos-none').code, 1);
  assert.match(run('--help').out, /chief-of-staff board/);
  assert.equal(run('note', 'cos-none', 'x').code, 1);
  assert.equal(run('scan', 'svn').code, 2);
  assert.equal(run('intake', 'email').code, 2);
});

test('log-after capture and notes', () => {
  const { run, json } = workspace();
  const done = id(json('add', 'Hotfix login', '--org', 'cmm', '--done', '--requester', 'Kim', '--note', 'fixed before logging'));
  assert.match(run('show', done).out, /done/);
  assert.equal(run('note', done, 'follow-up sent').code, 0);
  assert.match(run('show', done).out, /follow-up sent/);
});

test('intake from the phone note refuses without a configured note and records the failure', () => {
  const { run } = workspace();
  const result = run('intake', 'notes');
  assert.equal(result.code, 1);
  assert.match(result.err, /notes\.inbox/);
  assert.equal(run('intake', 'nothing').code, 2);
});

test('the shipped-work log records a failure when gh cannot be run', () => {
  const { run, env } = workspace();
  const result = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', CLI, 'intake', 'shipped', '--since', '2026-12-01'], {
    env: { ...env, PATH: '/nonexistent' },
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Shipped-work log failed/);
  assert.match(run('cursor', 'get', 'shipped').out, /^$/);
});

test('people can be updated and the now page is written to the board folder', () => {
  const { run, home } = workspace();
  assert.equal(run('people', 'set', 'Sam', '--role', 'Backend engineer', '--page', 'areas/team/sam.md').code, 0);
  assert.match(run('people').out, /Sam  dreamon  -\s+Backend engineer/);
  assert.match(run('people', 'set', 'Nobody', '--role', 'x').err, /not in the people list/);
  assert.equal(run('people', 'add', 'Kim', '--org', 'cmm', '--role', 'Sales').code, 0);
  writeFileSync(join(home, 'sessions.yaml'), '- name: CRM lists\n  org: cmm\n  owns: CRM lists\n  waiting_on_user:\n    - keep the card or not\n');
  run('add', 'Fix bond prices', '--org', 'cmm', '--status', 'ready');
  assert.match(run('now', '--dry-run').out, /- Fix bond prices/);
  assert.equal(existsSync(join(home, 'now.md')), false);
  assert.match(run('now').out, /now page written \(1 open items, 1 waiting on you\)/);
  const page = readFileSync(join(home, 'now.md'), 'utf8');
  assert.match(page, /\[\[areas\/team\/sam\\\|Sam\]\]/);
  assert.match(page, /keep the card or not/);
});

test('decisions are asked once, listed with a recommendation, and answered onto their item', () => {
  const { run, json, home } = workspace();
  const item = id(json('add', 'Receipt email layout', '--org', 'cmm'));
  assert.match(run('decide').out, /Nothing is waiting/);
  assert.match(run('decide', 'add', 'Rename the paywall too?', '--org', 'cmm').err, /recommendation/);
  assert.match(run('decide', 'add', 'Rename the paywall too?', '--org', 'cmm', '--recommend', 'No', '--item', 'cos-nope').err, /No item/);
  const added = run('decide', 'add', 'Rename the paywall too?', '--org', 'cmm', '--recommend', 'No, ask Kim', '--option', 'Yes', '--option', 'No', '--session', 'Payments', '--item', item);
  assert.match(added.out, /dec-2026-12-16-001 added/);
  assert.match(run('decide', 'add', 'rename the paywall too', '--org', 'cmm', '--recommend', 'x', '--session', 'Payments').out, /already asks this/);
  run('decide', 'add', 'Publish the release?', '--org', 'dreamon', '--recommend', 'Yes');
  const list = run('decide').out;
  assert.match(list, /1\. \[cmm\] Rename the paywall too\?\n   Recommended: No, ask Kim\n   Options: Yes \/ No\n   session "Payments" · cos-/);
  assert.match(list, /2\. \[dreamon\] Publish the release\?/);
  assert.doesNotMatch(run('decide', '--org', 'dreamon').out, /paywall/);
  assert.match(run('now', '--dry-run').out, /Rename the paywall too\? Recommended: No, ask Kim/);
  assert.match(run('decide', 'answer', 'dec-2026-12-16-001', 'No').out, /answered/);
  assert.match(readFileSync(join(home, 'items', `${item}.md`), 'utf8'), /decided: Rename the paywall too\? -> No/);
  assert.match(run('decide', 'answer', 'dec-2026-12-16-001', 'Yes').err, /already answered/);
  assert.match(run('decide', 'drop', 'dec-2026-12-16-002', 'not needed').out, /dropped/);
  assert.match(run('decide').out, /Nothing is waiting/);
  assert.match(run('decide', '--all').out, /Dropped: not needed/);
  assert.match(run('decide', 'answer', 'dec-nope', 'x').err, /No decision/);
  assert.match(run('decide', 'frob').err, /Unknown decide action/);
});
