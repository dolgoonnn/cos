/** Slack intake: searches your DMs, mentions and own messages with a user token. Message text is never written to disk. */

import { readSecret } from './keychain.ts';
import { CosError, isRecord } from './model.ts';

export const SLACK_KEYCHAIN_SERVICE = 'cos-slack-user';
const API = 'https://slack.com/api';
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const FIRST_RUN_DAYS = 3;
const DAY_SECONDS = 86_400;

export type SlackChannelKind = 'dm' | 'group' | 'channel';

export interface SlackMessage {
  id: string;
  channel: string;
  channel_kind: SlackChannelKind;
  author: string;
  author_id: string;
  from_me: boolean;
  mentions_me: boolean;
  is_reply: boolean;
  timestamp: string;
  content: string;
  link: string;
}

/** Calls one Slack Web API method and returns its decoded body. */
export type SlackCall = (method: string, params: Record<string, string>) => Promise<unknown>;

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** The cursor is the Unix time of the newest message read, as Slack writes it ("1797394370.123456"). */
export function parseSlackCursor(raw: string | null): number | null {
  if (raw === null || !/^\d+(\.\d+)?$/.test(raw.trim())) return null;
  return Number(raw.trim());
}

/** Slack's `after:` excludes the named day, so search from two days before the cursor and filter by time. */
export function searchAfterDate(cursor: number | null, nowSeconds: number): string {
  const from = (cursor ?? nowSeconds - FIRST_RUN_DAYS * DAY_SECONDS) - 2 * DAY_SECONDS;
  return new Date(from * 1000).toISOString().slice(0, 10);
}

export function buildQueries(myId: string, after: string): string[] {
  return [`is:dm after:${after}`, `<@${myId}> after:${after}`, `from:<@${myId}> after:${after}`];
}

function threadParent(permalink: string): string | null {
  const match = /[?&]thread_ts=(\d+\.\d+)/.exec(permalink);
  return match?.[1] ?? null;
}

export function mapMatch(raw: unknown, myId: string): SlackMessage | null {
  if (!isRecord(raw)) return null;
  const ts = text(raw['ts']);
  const channel = isRecord(raw['channel']) ? raw['channel'] : null;
  if (!/^\d+\.\d+$/.test(ts) || channel === null || text(channel['id']) === '') return null;
  const authorId = text(raw['user']);
  const content = text(raw['text']);
  const link = text(raw['permalink']);
  const parent = threadParent(link);
  const kind: SlackChannelKind = channel['is_im'] === true ? 'dm' : channel['is_mpim'] === true ? 'group' : 'channel';
  return {
    id: `${text(channel['id'])}:${ts}`,
    channel: text(channel['name']) || text(channel['id']),
    channel_kind: kind,
    author: text(raw['username']) || authorId,
    author_id: authorId,
    from_me: authorId === myId,
    mentions_me: content.includes(`<@${myId}`) || /<!(channel|here|everyone)>/.test(content),
    is_reply: parent !== null && parent !== ts,
    timestamp: new Date(Number(ts) * 1000).toISOString(),
    content,
    link,
  };
}

function timeOf(message: SlackMessage): string {
  return message.id.slice(message.id.indexOf(':') + 1);
}

/** The newest message time seen, never earlier than the previous cursor. */
export function nextSlackCursor(previous: string | null, messages: readonly SlackMessage[]): string {
  let newest = previous !== null && parseSlackCursor(previous) !== null ? previous.trim() : '0';
  for (const message of messages) {
    const ts = timeOf(message);
    if (Number(ts) > Number(newest)) newest = ts;
  }
  return newest;
}

export function readSlackToken(): string {
  const token = readSecret(SLACK_KEYCHAIN_SERVICE);
  if (token === null) {
    throw new CosError('no-slack-token', `No Slack user token in the keychain (service "${SLACK_KEYCHAIN_SERVICE}")`);
  }
  return token;
}

/** A Slack Web API caller for one token. Throws when Slack refuses the call. */
export function slackClient(token: string): SlackCall {
  return async (method, params) => {
    const response = await fetch(`${API}/${method}?${new URLSearchParams(params).toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new CosError('slack-http', `Slack returned ${response.status} for ${method}`);
    const body: unknown = await response.json();
    if (!isRecord(body) || body['ok'] !== true) {
      const reason = isRecord(body) ? text(body['error']) : '';
      throw new CosError('slack-api', `Slack refused ${method}: ${reason || 'unknown error'}`);
    }
    return body;
  };
}

export interface SlackFetch {
  messages: SlackMessage[];
  next_cursor: string;
}

/** Reads messages newer than the cursor from your DMs, your mentions and what you wrote yourself. */
export async function fetchSlack(call: SlackCall, rawCursor: string | null, nowSeconds: number): Promise<SlackFetch> {
  const identity = await call('auth.test', {});
  const myId = isRecord(identity) ? text(identity['user_id']) : '';
  if (myId === '') throw new CosError('slack-api', 'Slack did not say who the token belongs to');

  const cursor = parseSlackCursor(rawCursor);
  const since = cursor ?? nowSeconds - FIRST_RUN_DAYS * DAY_SECONDS;
  const found = new Map<string, SlackMessage>();

  for (const query of buildQueries(myId, searchAfterDate(cursor, nowSeconds))) {
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const body = await call('search.messages', {
        query,
        count: String(PAGE_SIZE),
        page: String(page),
        sort: 'timestamp',
        sort_dir: 'desc',
      });
      const result = isRecord(body) && isRecord(body['messages']) ? body['messages'] : {};
      const matches = Array.isArray(result['matches']) ? (result['matches'] as unknown[]) : [];
      for (const raw of matches) {
        const message = mapMatch(raw, myId);
        if (message !== null && Number(timeOf(message)) > since) found.set(message.id, message);
      }
      const paging = isRecord(result['paging']) ? result['paging'] : {};
      const pages = typeof paging['pages'] === 'number' ? paging['pages'] : 1;
      if (page >= pages || matches.length === 0) break;
    }
  }

  const messages = [...found.values()].sort((a, b) => Number(timeOf(a)) - Number(timeOf(b)));
  return { messages, next_cursor: nextSlackCursor(cursor === null ? null : rawCursor, messages) };
}
