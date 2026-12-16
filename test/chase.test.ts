import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chaseList, isOverdue, markChased, markPersonChased } from '../src/chase.ts';
import { TODAY, code, make } from './helpers.ts';

function waiting(person: string, followUp: string, extra: Parameters<typeof make>[1] = {}) {
  return make({ status: 'waiting', waiting_on: person, follow_up: followUp }, extra);
}

test('an item is overdue from its follow-up date onward', () => {
  assert.equal(isOverdue(waiting('Sam', TODAY), TODAY), true);
  assert.equal(isOverdue(waiting('Sam', '2026-12-15'), TODAY), true);
  assert.equal(isOverdue(waiting('Sam', '2026-12-17'), TODAY), false);
  assert.equal(isOverdue(make({ waiting_on: 'Sam', follow_up: TODAY }), TODAY), false); // still in the inbox
});

test('the chase list groups by person, most overdue first', () => {
  const rows = chaseList(
    [
      waiting('Alex', '2026-12-20'),
      waiting('Sam', TODAY, { waiting_since: '2026-12-10' }),
      waiting('Sam', '2026-12-14', { waiting_since: '2026-12-01', chases: 3 }),
      waiting('Sam', '2026-12-25'),
      make({ status: 'ready' }),
    ],
    TODAY,
  );
  assert.deepEqual(rows.map((row) => row.person), ['Sam', 'Alex']);
  const sam = rows[0]!;
  assert.equal(sam.overdue, 2);
  assert.equal(sam.escalate, 1);
  assert.deepEqual(sam.entries.map((entry) => entry.waiting_days), [15, 6, 0]);
  assert.equal(sam.entries[0]!.escalate, true);
  assert.equal(rows[1]!.overdue, 0);
  assert.deepEqual(chaseList([], TODAY), []);
});

test('a nudge counts up and moves the follow-up two working days on', () => {
  const chased = markChased(waiting('Sam', TODAY), TODAY);
  assert.equal(chased.chases, 1);
  assert.equal(chased.last_chased, TODAY);
  assert.equal(chased.follow_up, '2026-12-18');
  assert.equal(markChased(waiting('Sam', TODAY), '2026-12-18').follow_up, '2026-12-22'); // over a weekend
});

test('a fourth nudge is refused, and so is chasing something not waiting', () => {
  assert.equal(code(() => markChased(waiting('Sam', TODAY, { chases: 3 }), TODAY)), 'chase-limit');
  assert.equal(markChased(waiting('Sam', TODAY, { chases: 2 }), TODAY).chases, 3);
  assert.equal(code(() => markChased(make({ status: 'ready' }), TODAY)), 'not-waiting');
});

test('one nudge to a person covers their overdue items only', () => {
  const items = [
    waiting('Sam', TODAY),
    waiting('Sam', '2026-12-10', { chases: 3 }),
    waiting('Sam', '2026-12-30'),
    waiting('Alex', TODAY),
  ];
  const result = markPersonChased(items, 'Sam', TODAY);
  assert.deepEqual(result.chased.map((item) => item.id), [items[0]!.id]);
  assert.deepEqual(result.atLimit.map((item) => item.id), [items[1]!.id]);
  assert.deepEqual(markPersonChased(items, 'Lee', TODAY), { chased: [], atLimit: [] });
});
