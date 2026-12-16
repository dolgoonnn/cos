/** Discord intake: reads channel messages through a bot. Message text is never written to disk. */

import { execFileSync } from 'node:child_process';
import type { Config, DiscordChannel } from './config.ts';
import { CosError, isRecord } from './model.ts';

export const KEYCHAIN_SERVICE = 'cos-discord-bot';
const API = 'https://discord.com/api/v10';
const FIRST_RUN_LIMIT = 50;
const PAGE_LIMIT = 100;

export interface DiscordMessage {
  id: string;
  channel: string;
  author: string;
  author_id: string;
  from_me: boolean;
  mentions_me: boolean;
  is_reply: boolean;
  timestamp: string;
  content: string;
  link: string;
}

/** Channel id → id of the last message read. */
export type DiscordCursor = Record<string, string>;

export function parseCursor(raw: string | null): DiscordCursor {
  if (raw === null || raw === '') return {};
  try {
    const data: unknown = JSON.parse(raw);
    if (!isRecord(data)) return {};
    const cursor: DiscordCursor = {};
    for (const [channel, id] of Object.entries(data)) {
      if (typeof id === 'string' && /^\d+$/.test(id)) cursor[channel] = id;
    }
    return cursor;
  } catch {
    return {};
  }
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function mapMessage(
  raw: unknown,
  channel: DiscordChannel,
  guildId: string | null,
  myId: string | null,
): DiscordMessage | null {
  if (!isRecord(raw)) return null;
  const id = text(raw['id']);
  const author = isRecord(raw['author']) ? raw['author'] : null;
  if (id === '' || author === null || author['bot'] === true) return null;
  const authorId = text(author['id']);
  const mentions = Array.isArray(raw['mentions']) ? (raw['mentions'] as unknown[]) : [];
  return {
    id,
    channel: channel.name,
    author: text(author['global_name']) || text(author['username']),
    author_id: authorId,
    from_me: myId !== null && authorId === myId,
    mentions_me:
      raw['mention_everyone'] === true ||
      (myId !== null && mentions.some((mention) => isRecord(mention) && mention['id'] === myId)),
    is_reply: isRecord(raw['message_reference']),
    timestamp: text(raw['timestamp']),
    content: text(raw['content']),
    link: `https://discord.com/channels/${guildId ?? '@me'}/${channel.id}/${id}`,
  };
}

/** Advances each channel's cursor to the newest message seen. Ids are compared as numbers. */
export function nextCursor(previous: DiscordCursor, seen: Record<string, readonly string[]>): DiscordCursor {
  const next: DiscordCursor = { ...previous };
  for (const [channel, ids] of Object.entries(seen)) {
    let newest = next[channel] === undefined ? 0n : BigInt(next[channel]);
    for (const id of ids) {
      const value = BigInt(id);
      if (value > newest) newest = value;
    }
    if (newest > 0n) next[channel] = newest.toString();
  }
  return next;
}

export function readToken(): string {
  try {
    const token = execFileSync('security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-w'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (token !== '') return token;
  } catch {
    // fall through to the error below
  }
  throw new CosError('no-discord-token', `No Discord bot token in the keychain (service "${KEYCHAIN_SERVICE}")`);
}

export interface DiscordFetch {
  messages: DiscordMessage[];
  next_cursor: string;
}

/** Reads new messages from every configured channel. Throws on the first failure. */
export async function fetchMessages(config: Config, token: string, cursor: DiscordCursor): Promise<DiscordFetch> {
  if (config.discord_channels.length === 0) {
    throw new CosError('no-discord-channels', 'No Discord channels are listed in config.yaml');
  }
  const messages: DiscordMessage[] = [];
  const seen: Record<string, string[]> = {};
  for (const channel of config.discord_channels) {
    const after = cursor[channel.id];
    const query = after === undefined ? `limit=${FIRST_RUN_LIMIT}` : `limit=${PAGE_LIMIT}&after=${after}`;
    const response = await fetch(`${API}/channels/${channel.id}/messages?${query}`, {
      headers: { Authorization: `Bot ${token}` },
    });
    if (!response.ok) {
      throw new CosError('discord-http', `Discord returned ${response.status} for #${channel.name}`);
    }
    const page: unknown = await response.json();
    if (!Array.isArray(page)) continue;
    seen[channel.id] = [];
    for (const raw of page as unknown[]) {
      const message = mapMessage(raw, channel, config.discord_guild_id, config.discord_user_id);
      if (isRecord(raw) && typeof raw['id'] === 'string') seen[channel.id]?.push(raw['id']);
      if (message !== null) messages.push(message);
    }
  }
  messages.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  return { messages, next_cursor: JSON.stringify(nextCursor(cursor, seen)) };
}
