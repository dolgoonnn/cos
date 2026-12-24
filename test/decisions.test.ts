import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { QuestionStore, buildQuestion, closeQuestion, findOpenDuplicate, isForcedQuestion, parseQuestion, parseQuestionFile, queue, renderQuestionFile } from '../src/decisions.ts';
import { TODAY, code } from './helpers.ts';

const base = { org: 'cmm' as const, question: 'Keep the  From CMM card?', recommendation: 'Keep it, hide when empty' };

test('a question needs a question and a recommendation, and is stored on one line', () => {
  const entry = buildQuestion('dec-2026-12-16-001', { ...base, options: ['Keep', ' ', 'Remove'], session: 'Banners', item: 'cos-2026-12-16-041' }, TODAY);
  assert.equal(entry.question, 'Keep the From CMM card?');
  assert.deepEqual(entry.options, ['Keep', 'Remove']);
  assert.deepEqual([entry.status, entry.answer, entry.asked, entry.answered], ['open', null, TODAY, null]);
  assert.equal(code(() => buildQuestion('x', { ...base, question: '  ' }, TODAY)), 'invalid-decision');
  assert.equal(code(() => buildQuestion('x', { ...base, recommendation: '' }, TODAY)), 'invalid-decision');
});

test('a question survives a round trip through its file', () => {
  const open = buildQuestion('dec-2026-12-16-001', { ...base, options: ['Keep', 'Remove'], session: 'Banners', item: 'cos-2026-12-16-041' }, TODAY);
  assert.deepEqual(parseQuestionFile(renderQuestionFile(open)), open);
  const closed = closeQuestion(open, 'answered', 'Keep it', '2026-12-17');
  assert.deepEqual(parseQuestionFile(renderQuestionFile(closed)), closed);
  const bare = buildQuestion('dec-2026-12-16-002', base, TODAY);
  assert.deepEqual(parseQuestionFile(renderQuestionFile(bare)), bare);
  assert.doesNotMatch(renderQuestionFile(bare), /options|session|item|answer/);
});

test('bad files are refused with the field named', () => {
  const good = { type: 'cos-decision', id: 'dec-1', org: 'cmm', status: 'open', question: 'Q', recommendation: 'R', asked: TODAY };
  assert.equal(parseQuestion(good).id, 'dec-1');
  assert.equal(code(() => parseQuestion('x')), 'invalid-decision');
  assert.equal(code(() => parseQuestionFile('no frontmatter')), 'invalid-decision');
  for (const bad of [{ type: 'cos-item' }, { org: 'nope' }, { status: 'maybe' }, { asked: 'soon' }, { answered: 'later' }, { question: '' }, { recommendation: 5 }, { session: 5 }]) {
    assert.equal(code(() => parseQuestion({ ...good, ...bad })), 'invalid-decision', JSON.stringify(bad));
  }
});

test('the same open question from the same session is found again', () => {
  const list = [buildQuestion('dec-1', { ...base, session: 'Banners' }, TODAY)];
  assert.equal(findOpenDuplicate(list, 'keep the from cmm card', 'Banners')?.id, 'dec-1');
  assert.equal(findOpenDuplicate(list, 'Keep the From CMM card?', 'Other'), null);
  assert.equal(findOpenDuplicate(list, 'Something else', 'Banners'), null);
  const closed = list.map((entry) => closeQuestion(entry, 'dropped', 'not needed', TODAY));
  assert.equal(findOpenDuplicate(closed, 'Keep the From CMM card?', 'Banners'), null);
});

test('questions older than five working days come first, then per org and session', () => {
  const old = buildQuestion('dec-2026-12-09-001', { ...base, org: 'personal' }, '2026-12-09');
  const edge = buildQuestion('dec-2026-12-10-001', { ...base, org: 'dreamon' }, '2026-12-10');
  const cmmB = buildQuestion('dec-2026-12-16-002', { ...base, session: 'B' }, TODAY);
  const cmmA = buildQuestion('dec-2026-12-16-003', { ...base, session: 'A' }, TODAY);
  const cmmNone = buildQuestion('dec-2026-12-16-004', base, TODAY);
  const done = closeQuestion(buildQuestion('dec-2026-12-01-001', base, '2026-12-01'), 'answered', 'yes', TODAY);
  assert.deepEqual([isForcedQuestion(old, TODAY), isForcedQuestion(edge, TODAY), isForcedQuestion(done, TODAY)], [true, false, false]);
  assert.deepEqual(queue([cmmB, edge, done, cmmA, old, cmmNone], TODAY).map((entry) => entry.id), [old.id, cmmNone.id, cmmA.id, cmmB.id, edge.id]);
});

test('closing needs words and happens once', () => {
  const open = buildQuestion('dec-1', base, TODAY);
  assert.equal(code(() => closeQuestion(open, 'answered', '  ', TODAY)), 'usage');
  const closed = closeQuestion(open, 'dropped', 'no longer  needed', TODAY);
  assert.deepEqual([closed.status, closed.answer, closed.answered], ['dropped', 'no longer needed', TODAY]);
  assert.equal(code(() => closeQuestion(closed, 'answered', 'yes', TODAY)), 'already-closed');
});

test('the store allocates ids per day, saves in place and reports unreadable files', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'cos-dec-')), 'decisions');
  const store = new QuestionStore(dir);
  assert.deepEqual(store.load(), { questions: [], problems: [] });
  const first = store.create(TODAY, base);
  const second = store.create(TODAY, { ...base, question: 'Another?' });
  assert.deepEqual([first.id, second.id], ['dec-2026-12-16-001', 'dec-2026-12-16-002']);
  store.save(closeQuestion(first, 'answered', 'Keep', TODAY));
  assert.match(readFileSync(join(dir, `${first.id}.md`), 'utf8'), /status: answered/);
  assert.equal(code(() => store.save({ ...first, id: 'dec-2026-12-16-099' })), 'not-found');
  writeFileSync(join(dir, 'dec-2026-12-16-050.md'), renderQuestionFile(second));
  writeFileSync(join(dir, 'broken.md'), 'nothing');
  writeFileSync(join(dir, 'notes.txt'), 'ignored');
  const loaded = store.load();
  assert.deepEqual(loaded.questions.map((entry) => entry.id), [first.id, second.id]);
  assert.deepEqual(loaded.problems.map((problem) => problem.file).sort(), ['broken.md', 'dec-2026-12-16-050.md']);
});
