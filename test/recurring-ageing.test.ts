import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expireStale, isForced, triageBatch } from '../src/ageing.ts';
import { isDue, parseTemplates, periodKey, planDuties, type Template } from '../src/recurring.ts';
import { TODAY, code, make } from './helpers.ts';

const weekly: Template = { id: 'one-on-one', title: '1:1 with Sam', org: 'dreamon', stream: null, cadence: 'weekly', day: 'thu', day_of_month: null, person: 'Sam' };
const monthly: Template = { ...weekly, id: 'finance-close', cadence: 'monthly', day: null, day_of_month: 20, org: 'personal', stream: 'finance', person: null };
const biweekly: Template = { ...weekly, id: 'sync', cadence: 'biweekly', day: 'mon' };

test('templates are validated', () => {
  const parsed = parseTemplates([
    { id: 'a-b', title: 'T', org: 'personal', stream: 'family', cadence: 'weekly', day: 'wed' },
    { id: 'm', title: 'M', org: 'cmm', cadence: 'monthly', day_of_month: 5, person: 'Alex' },
  ]);
  assert.equal(parsed[0]!.stream, 'family');
  assert.equal(parsed[1]!.day_of_month, 5);
  assert.equal(parsed[1]!.person, 'Alex');
  assert.deepEqual(parseTemplates(null), []);
  const bad = (entry: unknown): string => code(() => parseTemplates([entry]));
  assert.equal(code(() => parseTemplates({})), 'invalid-recurring');
  assert.equal(bad('x'), 'invalid-recurring');
  assert.equal(bad({ id: 'Bad Id', title: 'T', org: 'cmm', cadence: 'weekly', day: 'mon' }), 'invalid-recurring');
  assert.equal(bad({ id: 'a', title: '', org: 'cmm', cadence: 'weekly', day: 'mon' }), 'invalid-recurring');
  assert.equal(bad({ id: 'a', title: 'T', org: 'x', cadence: 'weekly', day: 'mon' }), 'invalid-recurring');
  assert.equal(bad({ id: 'a', title: 'T', org: 'cmm', cadence: 'daily', day: 'mon' }), 'invalid-recurring');
  assert.equal(bad({ id: 'a', title: 'T', org: 'cmm', cadence: 'weekly', day: 'funday' }), 'invalid-recurring');
  assert.equal(bad({ id: 'a', title: 'T', org: 'cmm', cadence: 'monthly', day_of_month: 31 }), 'invalid-recurring');
  assert.equal(bad({ id: 'a', title: 'T', org: 'cmm', cadence: 'weekly', day: 'mon', stream: 'nope' }), 'invalid-recurring');
  assert.equal(code(() => parseTemplates([{ id: 'a', title: 'T', org: 'cmm', cadence: 'weekly', day: 'mon' }, { id: 'a', title: 'T', org: 'cmm', cadence: 'weekly', day: 'tue' }])), 'invalid-recurring');
});

test('period keys and due days per cadence', () => {
  assert.equal(periodKey(weekly, TODAY), '2026-W51');
  assert.equal(periodKey(monthly, TODAY), '2026-12');
  assert.equal(periodKey(biweekly, '2026-12-21'), periodKey(biweekly, '2027-01-03')); // a two-week span
  assert.notEqual(periodKey(biweekly, '2026-12-21'), periodKey(biweekly, '2027-01-04'));
  assert.equal(isDue(weekly, '2026-12-16'), false); // Wednesday, due Thursday
  assert.equal(isDue(weekly, '2026-12-17'), true);
  assert.equal(isDue(weekly, '2026-12-19'), true); // still due later in the week if /gm was skipped
  assert.equal(isDue(monthly, '2026-12-19'), false);
  assert.equal(isDue(monthly, '2026-12-20'), true);
  assert.equal(isDue(biweekly, '2026-12-14') !== isDue(biweekly, '2026-12-21'), true); // every other week
  assert.equal(isDue({ ...weekly, day: null }, TODAY), false);
});

test('a duty is created once per period', () => {
  const first = planDuties([weekly, monthly], [], '2026-12-17');
  assert.equal(first.create.length, 1);
  const input = first.create[0]!;
  assert.equal(input.source_ref, 'recurring:one-on-one:2026-W51');
  assert.equal(input.kind, 'duty');
  assert.equal(input.status, 'ready');
  assert.equal(input.requester, 'Sam');
  const existing = make({ ...input });
  assert.deepEqual(planDuties([weekly], [existing], '2026-12-18'), { create: [], carry: [] });
  // Done this week: still nothing new until next week's day arrives.
  const done = make({ ...input, status: 'done' });
  assert.deepEqual(planDuties([weekly], [done], '2026-12-19'), { create: [], carry: [] });
  assert.equal(planDuties([weekly], [done], '2026-12-24').create.length, 1);
});

test('a missed duty is carried over instead of duplicated', () => {
  const lastWeek = make({ org: 'dreamon', ask: '1:1', kind: 'duty', status: 'ready', source: 'recurring', source_ref: 'recurring:one-on-one:2026-W50' });
  const plan = planDuties([weekly], [lastWeek], '2026-12-17');
  assert.deepEqual(plan.create, []);
  assert.deepEqual(plan.carry.map((item) => item.id), [lastWeek.id]);
  // Already marked: it is not reported again.
  assert.deepEqual(planDuties([weekly], [{ ...lastWeek, carried_over: true }], '2026-12-17'), { create: [], carry: [] });
});

test('your own stale inbox items expire; requests never do', () => {
  const oldMine = make({ created: '2026-12-11' });
  const oldRequest = make({ lane: 'request', created: '2026-12-01' });
  const freshMine = make({ created: '2026-12-12' });
  const oldReady = make({ status: 'ready', created: '2026-11-01' });
  const expired = expireStale([oldMine, oldRequest, freshMine, oldReady], TODAY);
  assert.deepEqual(expired.map((item) => item.id), [oldMine.id]);
  assert.equal(expired[0]!.status, 'dropped');
  assert.equal(expired[0]!.dropped_reason, 'expired');
  assert.equal(isForced(oldRequest, TODAY), true);
  assert.equal(isForced(oldMine, TODAY), false);
  assert.equal(isForced(make({ lane: 'request', created: '2026-12-12' }), TODAY), false);
});

test('triage shows overdue requests first and caps the sitting', () => {
  const forced = make({ lane: 'request', created: '2026-12-01' });
  const urgent = make({ class: 'expedite' });
  const dueSoon = make({ due: '2026-12-17' });
  const dueLater = make({ due: '2026-12-30' });
  const older = make({ created: '2026-12-14' });
  const newer = make({ created: '2026-12-15' });
  const notInbox = make({ status: 'ready' });
  const batch = triageBatch([newer, dueLater, older, urgent, notInbox, dueSoon, forced], TODAY);
  assert.deepEqual(batch.items.map((item) => item.id), [forced.id, urgent.id, dueSoon.id, dueLater.id, older.id, newer.id]);
  assert.equal(batch.rolledOver, 0);
  const many = Array.from({ length: 20 }, () => make());
  const capped = triageBatch(many, TODAY);
  assert.equal(capped.items.length, 15);
  assert.equal(capped.rolledOver, 5);
  assert.equal(triageBatch(many, TODAY, 3).items.length, 3);
});
