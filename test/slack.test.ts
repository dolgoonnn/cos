import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { CosError } from '../src/model.ts';
import {
  buildQueries,
  fetchSlack,
  mapMatch,
  nextSlackCursor,
  parseSlackCursor,
  searchAfterDate,
  slackClient,
  type SlackCall,
} from '../src/slack.ts';

const ME = 'U1';
const NOW = 1_797_400_000; // 2026-12-16T05:46:40Z

function match(ts: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ts,
    user: 'U2',
    username: 'alex',
    text: 'can you send the report?',
    channel: { id: 'C9', name: 'platform' },
    permalink: `https://x.slack.com/archives/C9/p${ts.replace('.', '')}`,
    ...over,
  };
}

test('the Slack cursor is a Unix time and anything else is ignored', () => {
  assert.equal(parseSlackCursor('1797394370'), 1797394370);
  assert.equal(parseSlackCursor(' 1797394370.000200 '), 1797394370.0002);
  assert.equal(parseSlackCursor(null), null);
  assert.equal(parseSlackCursor(''), null);
  assert.equal(parseSlackCursor('{"a":1}'), null);
});

test('the search starts two days before the cursor, or five days back on a first run', () => {
  assert.equal(searchAfterDate(NOW, NOW), '2026-12-14');
  assert.equal(searchAfterDate(null, NOW), '2026-12-11');
  assert.deepEqual(buildQueries(ME, '2026-12-14'), [
    'is:dm after:2026-12-14',
    '<@U1> after:2026-12-14',
    'from:<@U1> after:2026-12-14',
  ]);
});

test('a Slack match is mapped with who wrote it, whether it names you and whether it is a reply', () => {
  const plain = mapMatch(match('1797390000.000100'), ME);
  assert.deepEqual(plain, {
    id: 'C9:1797390000.000100',
    channel: 'platform',
    channel_kind: 'channel',
    author: 'alex',
    author_id: 'U2',
    from_me: false,
    mentions_me: false,
    is_reply: false,
    timestamp: '2026-12-16T03:00:00.000Z',
    content: 'can you send the report?',
    link: 'https://x.slack.com/archives/C9/p1797390000000100',
  });

  const reply = mapMatch(
    match('1797390500.000100', {
      text: '<@U1|me> any update?',
      permalink: 'https://x.slack.com/archives/C9/p1797390500000100?thread_ts=1797390000.000100&cid=C9',
    }),
    ME,
  );
  assert.equal(reply?.mentions_me, true);
  assert.equal(reply?.is_reply, true);

  const parent = mapMatch(
    match('1797390000.000100', { permalink: 'https://x.slack.com/archives/C9/p1?thread_ts=1797390000.000100' }),
    ME,
  );
  assert.equal(parent?.is_reply, false);

  const mine = mapMatch(match('1797390600.000100', { user: ME, username: '', channel: { id: 'D5', is_im: true } }), ME);
  assert.equal(mine?.from_me, true);
  assert.equal(mine?.author, 'U1');
  assert.equal(mine?.channel, 'D5');
  assert.equal(mine?.channel_kind, 'dm');

  assert.equal(mapMatch(match('1797390700.000100', { channel: { id: 'G1', name: 'grp', is_mpim: true } }), ME)?.channel_kind, 'group');
  assert.equal(mapMatch(match('1797390800.000100', { text: '<!here> standup' }), ME)?.mentions_me, true);
});

test('Slack matches without a time or a channel are dropped', () => {
  assert.equal(mapMatch('junk', ME), null);
  assert.equal(mapMatch(match('not-a-time'), ME), null);
  assert.equal(mapMatch(match('1797390000.000100', { channel: 'C9' }), ME), null);
  assert.equal(mapMatch(match('1797390000.000100', { channel: {} }), ME), null);
  const bare = mapMatch({ ts: '1797390000.000100', channel: { id: 'C9' } }, ME);
  assert.equal(bare?.content, '');
  assert.equal(bare?.link, '');
});

test('the Slack cursor only moves forward', () => {
  const older = mapMatch(match('1797390000.000100'), ME)!;
  const newer = mapMatch(match('1797399000.000200'), ME)!;
  assert.equal(nextSlackCursor('1797394370', [older]), '1797394370');
  assert.equal(nextSlackCursor('1797394370', [older, newer]), '1797399000.000200');
  assert.equal(nextSlackCursor(null, [older]), '1797390000.000100');
  assert.equal(nextSlackCursor('garbage', []), '0');
});

function fakeSlack(pages: Record<string, unknown[][]>): { call: SlackCall; calls: Array<Record<string, string>> } {
  const calls: Array<Record<string, string>> = [];
  const call: SlackCall = async (method, params) => {
    if (method === 'auth.test') return { ok: true, user_id: ME };
    calls.push(params);
    const kind = params['query']!.startsWith('is:dm') ? 'dm' : params['query']!.startsWith('<@') ? 'mention' : 'mine';
    const all = pages[kind] ?? [[]];
    const page = Number(params['page']);
    return { ok: true, messages: { matches: all[page - 1] ?? [], paging: { pages: all.length } } };
  };
  return { call, calls };
}

test('a Slack read merges the three searches, drops what was already read and returns the new cursor', async () => {
  const { call, calls } = fakeSlack({
    dm: [[match('1797399000.000200', { channel: { id: 'D5', is_im: true } })], [match('1797398000.000100', { channel: { id: 'D5', is_im: true } })]],
    mention: [[match('1797397000.000100', { text: '<@U1> review this' }), match('1797390000.000100', { text: '<@U1> old' })]],
    mine: [[match('1797397000.000100', { text: '<@U1> review this' }), 'junk']],
  });
  const result = await fetchSlack(call, '1797394370', NOW);
  assert.deepEqual(
    result.messages.map((message) => message.id),
    ['C9:1797397000.000100', 'D5:1797398000.000100', 'D5:1797399000.000200'],
  );
  assert.equal(result.next_cursor, '1797399000.000200');
  assert.equal(calls.length, 4);
  assert.equal(calls[0]!['query'], 'is:dm after:2026-12-14');
  assert.equal(calls[1]!['page'], '2');
});

test('a first Slack read looks three days back and an empty one keeps the cursor', async () => {
  const first = await fetchSlack(fakeSlack({ dm: [[match(String(NOW - 4 * 86_400) + '.000100'), match(String(NOW - 86_400) + '.000100')]] }).call, null, NOW);
  assert.equal(first.messages.length, 1);
  assert.equal(first.next_cursor, `${NOW - 86_400}.000100`);

  const empty = await fetchSlack(fakeSlack({}).call, '1797394370', NOW);
  assert.deepEqual(empty, { messages: [], next_cursor: '1797394370' });

  const odd: SlackCall = async (method) => (method === 'auth.test' ? { ok: true, user_id: ME } : 'not an object');
  assert.deepEqual((await fetchSlack(odd, null, NOW)).messages, []);
});

test('a Slack read fails when the token has no owner', async () => {
  await assert.rejects(fetchSlack(async () => ({ ok: true }), null, NOW), /who the token belongs to/);
  await assert.rejects(fetchSlack(async () => 'junk', null, NOW), CosError);
});

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function stubFetch(status: number, body: unknown): { urls: string[]; headers: Array<HeadersInit | undefined> } {
  const seen = { urls: [] as string[], headers: [] as Array<HeadersInit | undefined> };
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.urls.push(String(input));
    seen.headers.push(init?.headers);
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return seen;
}

test('the Slack client sends the token as a header and reports refusals', async () => {
  const seen = stubFetch(200, { ok: true, user_id: ME });
  assert.deepEqual(await slackClient('test-token')('auth.test', { a: 'b c' }), { ok: true, user_id: ME });
  assert.equal(seen.urls[0], 'https://slack.com/api/auth.test?a=b+c');
  assert.deepEqual(seen.headers[0], { Authorization: 'Bearer test-token' });

  stubFetch(200, { ok: false, error: 'missing_scope' });
  await assert.rejects(slackClient('t')('search.messages', {}), /Slack refused search.messages: missing_scope/);
  stubFetch(200, { ok: false });
  await assert.rejects(slackClient('t')('search.messages', {}), /unknown error/);
  stubFetch(200, 'junk');
  await assert.rejects(slackClient('t')('search.messages', {}), /unknown error/);
  stubFetch(429, {});
  await assert.rejects(slackClient('t')('search.messages', {}), /Slack returned 429/);
});
