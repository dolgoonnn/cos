import assert from 'node:assert/strict';
import { test } from 'node:test';
import { admitItem, checkPlacement, moveItem, openBlock } from '../src/rules.ts';
import { TODAY, code, ctx, make } from './helpers.ts';

test('triage decisions move an inbox item', () => {
  const item = make();
  assert.equal(moveItem(item, 'ready', ctx([item])).status, 'ready');
  assert.equal(moveItem(item, 'done', ctx([item])).status, 'done');
  const dropped = moveItem(item, 'dropped', ctx([item]));
  assert.equal(dropped.dropped_reason, 'declined');
  assert.equal(moveItem(item, 'dropped', ctx([item]), { dropped_reason: 'duplicate' }).dropped_reason, 'duplicate');
});

test('illegal moves are refused with the allowed options', () => {
  const inbox = make();
  assert.equal(code(() => moveItem(inbox, 'doing', ctx([inbox]))), 'bad-transition');
  assert.equal(code(() => moveItem(inbox, 'review', ctx([inbox]))), 'bad-transition');
  assert.equal(code(() => moveItem(inbox, 'inbox', ctx([inbox]))), 'no-change');
  const done = make({ status: 'done' });
  assert.throws(() => moveItem(done, 'ready', ctx([done])), /Allowed: none/);
});

test('an expired item can be restored to the inbox', () => {
  const dropped = make({}, { status: 'dropped', dropped_reason: 'expired' });
  const restored = moveItem(dropped, 'inbox', ctx([dropped]));
  assert.equal(restored.status, 'inbox');
  assert.equal(restored.dropped_reason, null);
});

test('waiting needs a known person and gets a default follow-up', () => {
  const item = make();
  assert.equal(code(() => moveItem(item, 'waiting', ctx([item]))), 'waiting-needs-person');
  assert.equal(code(() => moveItem(item, 'waiting', ctx([item]), { waiting_on: 'Nobody' })), 'unknown-person');
  const waiting = moveItem(item, 'waiting', ctx([item]), { waiting_on: 'sam-gh' });
  assert.equal(waiting.waiting_on, 'Sam'); // alias resolved to the canonical name
  assert.equal(waiting.follow_up, '2026-12-18'); // two working days
  assert.equal(waiting.waiting_since, TODAY);
  assert.equal(moveItem(item, 'waiting', ctx([item]), { waiting_on: 'Alex', follow_up: '2026-12-30' }).follow_up, '2026-12-30');
});

test('a proposed chase keeps its proposed person and date when confirmed', () => {
  const proposal = make({ waiting_on: 'Alex', follow_up: '2026-12-17' });
  const waiting = moveItem(proposal, 'waiting', ctx([proposal]));
  assert.equal(waiting.waiting_on, 'Alex');
  assert.equal(waiting.follow_up, '2026-12-17');
});

test('leaving waiting clears the follow-up; re-waiting on someone else resets the count', () => {
  const waiting = make({ status: 'waiting', waiting_on: 'Sam', follow_up: TODAY }, { chases: 2, last_chased: TODAY });
  const ready = moveItem(waiting, 'ready', ctx([waiting]));
  assert.equal(ready.follow_up, null);
  assert.equal(ready.chases, 2);
  const doing = moveItem(ready, 'doing', ctx([ready]));
  const same = moveItem(doing, 'waiting', ctx([doing]), { waiting_on: 'Sam' });
  assert.equal(same.chases, 2);
  const other = moveItem(doing, 'waiting', ctx([doing]), { waiting_on: 'Alex' });
  assert.equal(other.chases, 0);
  assert.equal(other.last_chased, null);
});

test('a fourth build item in progress for the same org is refused', () => {
  const running = [1, 2, 3].map(() => make({ status: 'ready' }, { status: 'doing' }));
  const next = make({ status: 'ready' });
  assert.equal(code(() => moveItem(next, 'doing', ctx([...running, next]))), 'doing-limit');
  // Another org has its own three slots.
  const other = make({ org: 'dreamon', status: 'ready' });
  assert.equal(moveItem(other, 'doing', ctx([...running, other])).status, 'doing');
  // Kinds without a slot do not count and are not blocked.
  const review = make({ kind: 'review', status: 'ready' });
  assert.equal(moveItem(review, 'doing', ctx([...running, review])).status, 'doing');
  const withAnswers = [...running.slice(0, 2), make({ kind: 'answer' }, { status: 'doing' })];
  assert.equal(moveItem(next, 'doing', ctx([...withAnswers, next])).status, 'doing');
  // Releases do take a slot.
  const release = make({ kind: 'release', status: 'ready' });
  assert.equal(code(() => moveItem(release, 'doing', ctx([...running, release]))), 'doing-limit');
});

test('one urgent item per org, outside the three slots and outside the block lock', () => {
  const running = [1, 2, 3].map(() => make({ status: 'ready' }, { status: 'doing' }));
  const urgent = make({ status: 'ready', class: 'expedite' });
  const block = { org: 'dreamon' as const, opened: 'x' };
  const started = moveItem(urgent, 'doing', ctx([...running, urgent], { block }));
  assert.equal(started.status, 'doing');
  const second = make({ status: 'ready', class: 'expedite' });
  assert.equal(code(() => moveItem(second, 'doing', ctx([...running, started, second]))), 'expedite-slot-taken');
  const elsewhere = make({ org: 'dreamon', status: 'ready', class: 'expedite' });
  assert.equal(moveItem(elsewhere, 'doing', ctx([started, elsewhere])).status, 'doing');
  // An urgent item does not use up one of the three standard slots.
  const standard = make({ status: 'ready' });
  assert.equal(moveItem(standard, 'doing', ctx([running[0]!, running[1]!, started, standard])).status, 'doing');
});

test('standard work cannot start while another org has the block', () => {
  const item = make({ status: 'ready' });
  const other = { org: 'dreamon' as const, opened: 'x' };
  assert.equal(code(() => moveItem(item, 'doing', ctx([item], { block: other }))), 'other-block-open');
  assert.equal(moveItem(item, 'doing', ctx([item], { block: { org: 'cmm', opened: 'x' } })).status, 'doing');
  assert.equal(moveItem(item, 'doing', ctx([item])).status, 'doing'); // manual session, no block open
});

test('work in progress can go to review, back, or be parked', () => {
  const doing = make({ status: 'ready' }, { status: 'doing' });
  const review = moveItem(doing, 'review', ctx([doing]));
  assert.equal(moveItem(review, 'done', ctx([review])).status, 'done');
  assert.equal(moveItem(review, 'doing', ctx([review])).status, 'doing');
  assert.equal(moveItem(doing, 'ready', ctx([doing])).status, 'ready');
});

test('admitItem guards creation', () => {
  assert.equal(code(() => admitItem(make({ status: 'doing' }), ctx([]))), 'bad-create-status');
  assert.equal(code(() => admitItem(make({ status: 'review' }), ctx([]))), 'bad-create-status');
  assert.equal(code(() => admitItem(make({ org: 'cmm', stream: 'finance' }), ctx([]))), 'stream-is-personal');
  assert.equal(code(() => admitItem(make({ status: 'waiting' }), ctx([]))), 'waiting-needs-person');
  const chase = admitItem(make({ org: 'personal', stream: 'finance', status: 'waiting', waiting_on: 'alex' }), ctx([]));
  assert.equal(chase.waiting_on, 'Alex');
  assert.equal(chase.follow_up, '2026-12-18');
  assert.equal(admitItem(make({ status: 'done' }), ctx([])).status, 'done');
});

test('checkPlacement leaves unruled statuses alone', () => {
  const item = make({ status: 'ready' });
  assert.equal(checkPlacement(item, ctx([item])), item);
});

test('only one block can be open', () => {
  const block = openBlock(null, 'cmm', 'now');
  assert.deepEqual(block, { org: 'cmm', opened: 'now' });
  assert.throws(() => openBlock(block, 'dreamon', 'later'), /cmm block is open/);
  assert.throws(() => openBlock(block, 'cmm', 'later'), /already open/);
  assert.equal(code(() => openBlock(block, 'personal', 'later')), 'block-open');
});
