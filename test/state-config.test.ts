import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DEFAULT_CONFIG, expandHome, parseConfig, readYaml, resolvePaths } from '../src/config.ts';
import { findPerson, parsePeople, toPeopleData } from '../src/people.ts';
import { healthLine, loadBlock, loadCursors, parseCursors, recordFailure, recordSuccess, saveBlock, saveCursors, sourceHealth } from '../src/state.ts';
import { code } from './helpers.ts';

test('a failed read never moves the cursor', () => {
  let cursors = recordSuccess({}, 'slack', 't1', 4, 'c-100');
  cursors = recordFailure(cursors, 'slack', 't2', 'sign-in expired');
  assert.equal(cursors['slack']!.cursor, 'c-100');
  assert.equal(cursors['slack']!.last_ok, 't1');
  assert.equal(cursors['slack']!.last_error, 'sign-in expired');
  cursors = recordSuccess(cursors, 'slack', 't3', 0, null);
  assert.equal(cursors['slack']!.cursor, 'c-100'); // success without a new cursor keeps the old one
  assert.equal(cursors['slack']!.last_error, null);
  assert.equal(recordFailure({}, 'discord', 't', 'no token')['discord']!.cursor, null);
});

test('the health line shouts about failures and unread sources', () => {
  let cursors = recordSuccess({}, 'github', 't', 4, null);
  cursors = recordFailure(cursors, 'slack', 't', 'sign-in expired');
  const rows = sourceHealth(cursors, ['github', 'slack', 'discord'], ['viber']);
  assert.deepEqual(rows.map((row) => row.state), ['ok', 'failed', 'never', 'manual']);
  assert.equal(healthLine(rows), 'github ok (4 new) · slack FAILED: sign-in expired · discord NOT READ YET · viber manual');
});

test('state files round-trip and tolerate junk', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cos-state-'));
  const cursorPath = join(dir, 'nested', 'cursors.json');
  assert.deepEqual(loadCursors(cursorPath), {});
  saveCursors(cursorPath, recordSuccess({}, 'github', 't', 2, 'x'));
  assert.equal(loadCursors(cursorPath)['github']!.last_count, 2);
  assert.deepEqual(parseCursors({ a: 'junk', b: { cursor: 5 } }), { b: { cursor: null, last_ok: null, last_count: 0, last_error: null, last_run: null } });
  const blockPath = join(dir, 'block.json');
  assert.equal(loadBlock(blockPath), null);
  saveBlock(blockPath, { org: 'cmm', opened: 'now' });
  assert.deepEqual(loadBlock(blockPath), { org: 'cmm', opened: 'now' });
  saveBlock(blockPath, null);
  assert.equal(loadBlock(blockPath), null);
  writeFileSync(blockPath, '{"org":"acme","opened":"x"}');
  assert.equal(loadBlock(blockPath), null);
  writeFileSync(blockPath, '{not json');
  assert.equal(code(() => loadBlock(blockPath)), 'corrupt-state');
});

test('people are found by name or alias, ignoring case', () => {
  const people = parsePeople([
    { name: ' Sam ', org: 'dreamon', channel: 'discord', handle: '@sam', aliases: ['sam-gh', 7] },
    { name: 'Alex', org: 'cmm' },
  ]);
  assert.equal(findPerson(people, 'SAM')?.name, 'Sam');
  assert.equal(findPerson(people, 'sam-gh')?.name, 'Sam');
  assert.equal(findPerson(people, 'Jo'), null);
  assert.deepEqual(people[0]!.aliases, ['sam-gh']);
  assert.deepEqual(toPeopleData(people), [
    { name: 'Sam', org: 'dreamon', channel: 'discord', handle: '@sam', aliases: ['sam-gh'] },
    { name: 'Alex', org: 'cmm' },
  ]);
  assert.deepEqual(parsePeople(null), []);
  assert.equal(code(() => parsePeople({})), 'invalid-people');
  assert.equal(code(() => parsePeople(['x'])), 'invalid-people');
  assert.equal(code(() => parsePeople([{ org: 'cmm' }])), 'invalid-people');
  assert.equal(code(() => parsePeople([{ name: 'X', org: 'acme' }])), 'invalid-people');
});

test('config is parsed with defaults and validated', () => {
  assert.equal(parseConfig(null), DEFAULT_CONFIG);
  const config = parseConfig({
    me: { github: 'octo-me', discord_id: 123 },
    github_owners: { 'Shop-Org': 'dreamon' },
    discord: { guild_id: '9', channels: [{ id: 42, name: 'dev' }, { id: '43' }, { name: 'no id' }, 'junk'] },
    scan: { root: '~/code', author: 'me', days: 14 },
    sources: { automatic: ['github'], manual: ['viber', 'phone'] },
  });
  assert.equal(config.github_login, 'octo-me');
  assert.equal(config.discord_user_id, '123');
  assert.deepEqual(config.github_owners, { 'shop-org': 'dreamon' });
  assert.deepEqual(config.discord_channels, [{ id: '42', name: 'dev' }, { id: '43', name: '43' }]);
  assert.equal(config.scan_days, 14);
  assert.deepEqual(config.automatic_sources, ['github']);
  assert.equal(parseConfig({ scan: { days: -1 } }).scan_days, 30);
  assert.equal(code(() => parseConfig([])), 'invalid-config');
  assert.equal(code(() => parseConfig({ github_owners: { x: 'acme' } })), 'invalid-config');
});

test('the board folder comes from the environment, then the pointer file, then a default', () => {
  assert.equal(expandHome('~/x'), join(homedir(), 'x'));
  assert.equal(expandHome('/abs'), '/abs');
  const paths = resolvePaths({ COS_HOME: '/vault/cos', COS_STATE: '/state' });
  assert.equal(paths.items, '/vault/cos/items');
  assert.equal(paths.cursors, '/state/cursors.json');
  const dir = mkdtempSync(join(tmpdir(), 'cos-pointer-'));
  const pointer = join(dir, 'home');
  assert.equal(resolvePaths({}, pointer).home, join(homedir(), 'cos'));
  writeFileSync(pointer, '  ~/notes/board\n');
  assert.equal(resolvePaths({}, pointer).home, join(homedir(), 'notes/board'));
  assert.equal(resolvePaths({ COS_HOME: '/explicit' }, pointer).home, '/explicit');
  writeFileSync(pointer, '\n');
  assert.equal(resolvePaths({}, pointer).home, join(homedir(), 'cos'));
  assert.equal(resolvePaths({}, pointer).state, join(homedir(), '.local/state/cos'));
});

test('readYaml returns null for a missing file and names a broken one', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cos-yaml-'));
  assert.equal(readYaml(join(dir, 'none.yaml')), null);
  writeFileSync(join(dir, 'bad.yaml'), 'a: [1, 2');
  assert.equal(code(() => readYaml(join(dir, 'bad.yaml'))), 'invalid-yaml');
  writeFileSync(join(dir, 'ok.yaml'), 'a: 1');
  assert.deepEqual(readYaml(join(dir, 'ok.yaml')), { a: 1 });
});
