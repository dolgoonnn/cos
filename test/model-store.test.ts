import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildItem, isOpen, parseItem, toFrontmatter } from '../src/model.ts';
import { ItemStore, appendNote, findAnyByRef, findOpenByRef, parseItemFile, renderItemFile } from '../src/store.ts';
import { TODAY, code, make } from './helpers.ts';

function tempStore(): ItemStore {
  return new ItemStore(join(mkdtempSync(join(tmpdir(), 'cos-')), 'items'));
}

test('buildItem fills defaults', () => {
  const item = buildItem('cos-x-001', { org: 'dreamon', ask: '  Ship it  ' }, TODAY);
  assert.equal(item.ask, 'Ship it');
  assert.equal(item.lane, 'mine');
  assert.equal(item.kind, 'build');
  assert.equal(item.class, 'standard');
  assert.equal(item.status, 'inbox');
  assert.equal(item.source, 'manual');
  assert.equal(item.chases, 0);
  assert.equal(item.waiting_since, null);
  assert.equal(code(() => buildItem('x', { org: 'cmm', ask: '   ' }, TODAY)), 'invalid-item');
});

test('buildItem stamps waiting_since for items created waiting', () => {
  assert.equal(buildItem('x', { org: 'cmm', ask: 'a', status: 'waiting' }, TODAY).waiting_since, TODAY);
});

test('an item survives a round trip through its file', () => {
  const item = make(
    { org: 'personal', stream: 'finance', ask: 'Invoice: number "three"', requester: 'Alex', source_ref: 'https://x/1', due: '2026-12-20', body: '- note' },
    { chases: 2, last_chased: TODAY, waiting_on: 'Alex', carried_over: true },
  );
  assert.deepEqual(parseItemFile(renderItemFile(item)), item);
});

test('empty optional fields are left out of the frontmatter', () => {
  const front = toFrontmatter(make());
  assert.equal('requester' in front, false);
  assert.equal('chases' in front, false);
  assert.equal('carried_over' in front, false);
  assert.equal(front['type'], 'cos-item');
});

test('parseItem names the bad field', () => {
  const good = toFrontmatter(make());
  assert.throws(() => parseItem({ ...good, org: 'acme' }, ''), /"org" must be one of/);
  assert.throws(() => parseItem({ ...good, status: 'started' }, ''), /"status"/);
  assert.throws(() => parseItem({ ...good, created: '16-12-2026' }, ''), /"created" must be a YYYY-MM-DD/);
  assert.throws(() => parseItem({ ...good, due: 'friday' }, ''), /"due"/);
  assert.throws(() => parseItem({ ...good, chases: -1 }, ''), /"chases"/);
  assert.throws(() => parseItem({ ...good, ask: '' }, ''), /"ask"/);
  assert.throws(() => parseItem({ ...good, requester: 5 }, ''), /"requester"/);
  assert.throws(() => parseItem({ ...good, stream: 'work' }, ''), /"stream"/);
  assert.throws(() => parseItem({ ...good, type: 'note' }, ''), /"type"/);
  assert.throws(() => parseItem('nope', ''), /not a mapping/);
  assert.throws(() => parseItemFile('no frontmatter here'), /no frontmatter/);
});

test('isOpen is false only for done and dropped', () => {
  assert.equal(isOpen(make({ status: 'waiting' })), true);
  assert.equal(isOpen(make({ status: 'done' })), false);
  assert.equal(isOpen(make({}, { status: 'dropped' })), false);
});

test('the store allocates sequential ids and never reuses one', () => {
  const store = tempStore();
  const first = store.create(TODAY, (id) => buildItem(id, { org: 'cmm', ask: 'one' }, TODAY));
  const second = store.create(TODAY, (id) => buildItem(id, { org: 'cmm', ask: 'two' }, TODAY));
  assert.equal(first.id, `cos-${TODAY}-001`);
  assert.equal(second.id, `cos-${TODAY}-002`);
  // A stray file with the next id forces the allocator to skip it.
  writeFileSync(join(store.dir, `cos-${TODAY}-004.md`), 'occupied');
  writeFileSync(join(store.dir, `cos-${TODAY}-zzz.md`), 'occupied');
  const third = store.create(TODAY, (id) => buildItem(id, { org: 'cmm', ask: 'three' }, TODAY));
  assert.equal(third.id, `cos-${TODAY}-005`);
});

test('a refused item leaves nothing on disk', () => {
  const store = tempStore();
  assert.throws(() =>
    store.create(TODAY, () => {
      throw new Error('refused');
    }),
  );
  assert.deepEqual(readdirSync(store.dir), []);
});

test('load skips broken files and reports them', () => {
  const store = tempStore();
  const item = store.create(TODAY, (id) => buildItem(id, { org: 'cmm', ask: 'fine' }, TODAY));
  writeFileSync(join(store.dir, 'broken.md'), '---\norg: [\n---\n');
  writeFileSync(join(store.dir, 'renamed.md'), renderItemFile(item));
  writeFileSync(join(store.dir, 'ignored.txt'), 'x');
  const { items, problems } = store.load();
  assert.deepEqual(items.map((entry) => entry.id), [item.id]);
  assert.deepEqual(problems.map((problem) => problem.file).sort(), ['broken.md', 'renamed.md']);
});

test('load on a missing folder is empty, and get/save refuse unknown ids', () => {
  const store = tempStore();
  assert.deepEqual(store.load(), { items: [], problems: [] });
  assert.equal(code(() => store.get('cos-nope')), 'not-found');
  assert.equal(code(() => store.save(make())), 'not-found');
});

test('save overwrites in place', () => {
  const store = tempStore();
  const item = store.create(TODAY, (id) => buildItem(id, { org: 'cmm', ask: 'before' }, TODAY));
  store.save({ ...item, ask: 'after' });
  assert.equal(store.get(item.id).ask, 'after');
  assert.deepEqual(readdirSync(store.dir), [`${item.id}.md`]);
});

test('source lookups distinguish open from closed', () => {
  const open = make({ source_ref: 'ref-a' });
  const closed = make({ source_ref: 'ref-b', status: 'done' });
  assert.equal(findOpenByRef([open, closed], 'ref-a')?.id, open.id);
  assert.equal(findOpenByRef([open, closed], 'ref-b'), null);
  assert.equal(findAnyByRef([open, closed], 'ref-b')?.id, closed.id);
  assert.equal(findAnyByRef([open, closed], 'ref-c'), null);
});

test('appendNote adds dated lines', () => {
  const once = appendNote(make(), ' first ', TODAY);
  assert.equal(once.body, `- ${TODAY}: first`);
  assert.equal(appendNote(once, 'second', TODAY).body, `- ${TODAY}: first\n- ${TODAY}: second`);
});
