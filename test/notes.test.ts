import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseConfig } from '../src/config.ts';
import { freshLines, lineRef, osascriptReader, parseNoteLines, readNote } from '../src/notes.ts';
import { code, make } from './helpers.ts';

test('a note becomes one line per ask, without its title, bullets or repeats', () => {
  const lines = parseNoteLines('\n  \nInbox\n\n- Call Sam about the invoice\n• [ ] Renew insurance\r\n2. Ask Alex for the staging dump\n  \ncall sam  about the INVOICE\n3 PRs to review', 'inbox');
  assert.deepEqual(
    lines.map((line) => line.text),
    ['Call Sam about the invoice', 'Renew insurance', 'Ask Alex for the staging dump', '3 PRs to review'],
  );
  assert.match(lines[0]!.ref, /^notes:[0-9a-f]{12}$/);
});

test('a first line that is not the title is kept', () => {
  assert.deepEqual(parseNoteLines('Buy milk\nInbox', 'Inbox').map((line) => line.text), ['Buy milk', 'Inbox']);
  assert.deepEqual(parseNoteLines('', 'Inbox'), []);
});

test('the reference ignores case and spacing only', () => {
  assert.equal(lineRef('Call  Sam'), lineRef('call sam'));
  assert.notEqual(lineRef('Call Sam'), lineRef('Call Sam today'));
});

test('lines already turned into items are skipped, open or closed', () => {
  const lines = parseNoteLines('Call Sam\nRenew insurance\nPay rent', 'Inbox');
  const items = [
    make({ source: 'notes', source_ref: lineRef('Call Sam') }),
    make({ source: 'notes', source_ref: lineRef('Pay rent') }, { status: 'done' }),
  ];
  assert.deepEqual(freshLines(lines, items).map((line) => line.text), ['Renew insurance']);
  const read = readNote('Inbox', items, () => 'Inbox\nCall Sam\nRenew insurance\nPay rent');
  assert.deepEqual({ note: read.note, count: read.lines.length, already: read.already }, { note: 'Inbox', count: 1, already: 2 });
});

test('reading needs a configured note and reports a reader failure', () => {
  assert.equal(code(() => readNote(null, [], () => '')), 'invalid-config');
  assert.throws(() => readNote('Inbox', [], () => { throw new Error('boom'); }), /boom/);
});

test('the note name comes from config.yaml', () => {
  assert.equal(parseConfig({ notes: { inbox: ' Inbox ' } }).notes_inbox, 'Inbox');
  assert.equal(parseConfig({}).notes_inbox, null);
});

test('the osascript reader turns a failed call into a readable reason', { skip: process.platform !== 'darwin' }, () => {
  const original = process.env['PATH'];
  process.env['PATH'] = '/nonexistent';
  try {
    assert.equal(code(() => osascriptReader('Inbox')), 'intake-failed');
  } finally {
    process.env['PATH'] = original;
  }
});
