import assert from 'node:assert/strict';
import { test } from 'node:test';
import { READY_LIMIT, collectNow, renderNow } from '../src/now.ts';
import { parsePeople, toPeopleData } from '../src/people.ts';
import { parseSessions } from '../src/sessions.ts';
import { buildQuestion } from '../src/decisions.ts';
import { PEOPLE, TODAY, code, make } from './helpers.ts';

const QUESTIONS = [
  buildQuestion('dec-2026-12-16-001', { org: 'dreamon', question: 'Publish 0.67.0?', recommendation: 'Yes, after the act is signed', session: 'Release' }, TODAY),
  buildQuestion('dec-2026-12-01-001', { org: 'cmm', question: 'Rename the plan everywhere?', recommendation: 'Ask Kim first' }, '2026-12-01'),
];

const SESSIONS = parseSessions([
  { name: 'CRM lists', org: 'cmm', owns: 'CRM lists | filters', open: ['PR 12 open', '', 3], waiting_on_user: ['keep the card or not'] },
  { name: 'Old', org: 'personal', owns: 'pc specs', finished: true, waiting_on_user: ['ignored'] },
]);

function input(items: ReturnType<typeof make>[]) {
  return { items, people: PEOPLE, sessions: SESSIONS, questions: QUESTIONS, today: TODAY, health: 'github ok (0 new)', generated: '2026-12-16 01:30 UTC' };
}

test('sessions are parsed, and bad entries are refused', () => {
  assert.deepEqual(SESSIONS[0], { name: 'CRM lists', org: 'cmm', owns: 'CRM lists | filters', open: ['PR 12 open'], waiting_on_user: ['keep the card or not'], finished: false });
  assert.deepEqual(parseSessions(null), []);
  assert.deepEqual(parseSessions([{ name: 'Bare', org: 'cmm' }])[0], { name: 'Bare', org: 'cmm', owns: '', open: [], waiting_on_user: [], finished: false });
  assert.equal(code(() => parseSessions({})), 'invalid-sessions');
  assert.equal(code(() => parseSessions(['x'])), 'invalid-sessions');
  assert.equal(code(() => parseSessions([{ org: 'cmm' }])), 'invalid-sessions');
  assert.equal(code(() => parseSessions([{ name: 'X', org: 'nope' }])), 'invalid-sessions');
});

test('people keep their role and note through a round trip', () => {
  const people = parsePeople([{ name: 'Kim', org: 'cmm', role: ' Sales lead ', note: 'areas/team/kim.md', channel: '' }]);
  assert.deepEqual(people[0], { name: 'Kim', org: 'cmm', channel: null, handle: null, aliases: [], role: 'Sales lead', note: 'areas/team/kim.md' });
  assert.deepEqual(toPeopleData(people), [{ name: 'Kim', org: 'cmm', role: 'Sales lead', note: 'areas/team/kim.md' }]);
});

test('the now page groups open work per org and counts what shipped', () => {
  const items = [
    make({ ask: 'Late one', status: 'ready' }),
    make({ ask: 'Dated | one', status: 'ready', due: '2026-12-18', requester: 'Alex' }),
    make({ ask: 'Sooner', status: 'ready', due: '2026-12-17' }),
    make({ ask: 'Under review', pr: 'https://github.com/o/r/pull/5' }, { status: 'review' }),
    make({ ask: 'Being built' }, { status: 'doing' }),
    make({ ask: 'Untriaged' }),
    make({ ask: 'Shipped and out', status: 'done', pr: 'https://github.com/o/r/pull/1' }, { version: 'released 2026-12-15', updated: '2026-12-15' }),
    make({ ask: 'Shipped only', status: 'done', pr: 'https://github.com/o/r/pull/2' }, { updated: '2026-12-10' }),
    make({ ask: 'Shipped long ago', status: 'done', pr: 'https://github.com/o/r/pull/3' }, { updated: '2026-12-09' }),
    make({ ask: 'Done without a PR', status: 'done' }),
    make({ org: 'dreamon', ask: 'Staging database' }, { status: 'waiting', waiting_on: 'Sam', waiting_since: '2026-12-10', follow_up: '2026-12-15', chases: 1 }),
  ];
  const now = collectNow(input(items));
  const cmm = now.orgs[0];
  assert.ok(cmm !== undefined);
  assert.deepEqual(cmm.ready.map((entry) => entry.ask), ['Sooner', 'Dated | one', 'Late one']);
  assert.deepEqual([cmm.doing.length, cmm.review.length, cmm.inbox, cmm.shipped, cmm.released, cmm.ready_more], [1, 1, 1, 2, 1, 0]);
  assert.deepEqual(now.waiting_on_others, [{ person: 'Sam', id: items[10]?.id, ask: 'Staging database', days: 6, chases: 1, overdue: true }]);
  assert.deepEqual(now.waiting_on_you, [{ session: 'CRM lists', org: 'cmm', question: 'keep the card or not' }]);
  assert.deepEqual(now.sessions.map((session) => session.name), ['CRM lists']);

  const page = renderNow(now);
  assert.match(page, /^---\ntype: now\ngenerated: '2026-12-16 01:30 UTC'\n---\n# Now/);
  assert.match(page, /Sources: github ok \(0 new\)/);
  assert.match(page, /- Dated \/ one · for Alex · due 2026-12-18 \(`cos-/);
  assert.match(page, /- Under review · \[PR\]\(https:\/\/github.com\/o\/r\/pull\/5\)/);
  assert.match(page, /Inbox: 1 to triage\. Shipped in the last 7 days: 2 merged, 1 of them released\./);
  assert.match(page, /- Sam: Staging database · 6 days · chased 1x · follow-up due/);
  assert.match(page, /- OVERDUE · cmm · Rename the plan everywhere\? Recommended: Ask Kim first \(`dec-2026-12-01-001`\)\n- dreamon · Publish 0\.67\.0\? Recommended: Yes, after the act is signed · session "Release" \(`dec-2026-12-16-001`\)/);
  assert.match(page, /- cmm · keep the card or not \(session "CRM lists", no recommendation yet\)/);
  assert.match(page, /\| CRM lists \| cmm \| CRM lists \/ filters \| PR 12 open \|/);
  assert.match(page, /\| \[\[areas\/team\/sam\\\|Sam\]\] \| dreamon \| Backend engineer \| discord \|/);
  assert.match(page, /\| Alex \| cmm \|  \| slack \|/);
  assert.doesNotMatch(page, /Old|ignored/);
});

test('an empty board still renders, and long ready lists are cut', () => {
  const empty = renderNow(collectNow({ items: [], people: [], sessions: [], questions: [], today: TODAY, health: '', generated: 'g' }));
  assert.match(empty, /Nobody\./);
  assert.match(empty, /Nothing recorded\./);
  assert.match(empty, /No sessions recorded\./);
  assert.match(empty, /No people recorded\./);
  const many = Array.from({ length: READY_LIMIT + 3 }, (_, index) => make({ ask: `Ready ${index}`, status: 'ready' }));
  const now = collectNow(input(many));
  assert.equal(now.orgs[0]?.ready.length, READY_LIMIT);
  assert.match(renderNow(now), /…and 3 more ready\./);
});
