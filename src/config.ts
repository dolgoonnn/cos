/** Where things live, and the settings read from the vault. */

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { CosError, ORGS, isOneOf, isRecord, type Org } from './model.ts';

export interface Paths {
  /** Vault folder holding items and settings. */
  home: string;
  items: string;
  config: string;
  people: string;
  recurring: string;
  sessions: string;
  decisions: string;
  /** The generated current-state page. */
  now: string;
  /** Machine-local state, kept out of the vault. */
  state: string;
  cursors: string;
  block: string;
}

export function expandHome(path: string): string {
  return path === '~' || path.startsWith('~/') ? join(homedir(), path.slice(1)) : path;
}

/** Where the board folder is recorded when COS_HOME is not set. */
export const HOME_POINTER = '~/.config/cos/home';

function pointedHome(pointer: string): string | null {
  const path = expandHome(pointer);
  if (!existsSync(path)) return null;
  const line = readFileSync(path, 'utf8').trim();
  return line === '' ? null : line;
}

/** Board folder: COS_HOME, else the path written in ~/.config/cos/home, else ~/cos. */
export function resolvePaths(env: NodeJS.ProcessEnv, pointer: string = HOME_POINTER): Paths {
  const home = expandHome(env['COS_HOME'] ?? pointedHome(pointer) ?? '~/cos');
  const state = expandHome(env['COS_STATE'] ?? '~/.local/state/cos');
  return {
    home,
    items: join(home, 'items'),
    config: join(home, 'config.yaml'),
    people: join(home, 'people.yaml'),
    recurring: join(home, 'recurring.yaml'),
    sessions: join(home, 'sessions.yaml'),
    decisions: join(home, 'decisions'),
    now: join(home, 'now.md'),
    state,
    cursors: join(state, 'cursors.json'),
    block: join(state, 'block.json'),
  };
}

export interface DiscordChannel {
  id: string;
  name: string;
}

export interface Config {
  github_login: string | null;
  /** GitHub owner (user or organization) → org on the board. */
  github_owners: Record<string, Org>;
  discord_user_id: string | null;
  discord_guild_id: string | null;
  discord_channels: DiscordChannel[];
  /** Name of the Apple Notes note read as the phone inbox. */
  notes_inbox: string | null;
  scan_root: string;
  scan_author: string | null;
  scan_days: number;
  automatic_sources: string[];
  manual_sources: string[];
}

export const DEFAULT_CONFIG: Config = {
  github_login: null,
  github_owners: {},
  discord_user_id: null,
  discord_guild_id: null,
  discord_channels: [],
  notes_inbox: null,
  scan_root: '~/projects',
  scan_author: null,
  scan_days: 30,
  automatic_sources: ['github', 'clickup', 'slack', 'discord'],
  manual_sources: ['viber'],
};

function text(value: unknown): string | null {
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  if (typeof value === 'number') return String(value);
  return null;
}

function stringList(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback;
  return value.filter((entry: unknown): entry is string => typeof entry === 'string');
}

export function parseConfig(data: unknown): Config {
  if (data === null || data === undefined) return DEFAULT_CONFIG;
  if (!isRecord(data)) throw new CosError('invalid-config', 'config.yaml must be a mapping');
  const me = isRecord(data['me']) ? data['me'] : {};
  const discord = isRecord(data['discord']) ? data['discord'] : {};
  const scan = isRecord(data['scan']) ? data['scan'] : {};
  const notes = isRecord(data['notes']) ? data['notes'] : {};
  const sources = isRecord(data['sources']) ? data['sources'] : {};

  const owners: Record<string, Org> = {};
  if (isRecord(data['github_owners'])) {
    for (const [owner, org] of Object.entries(data['github_owners'])) {
      if (!isOneOf(ORGS, org)) {
        throw new CosError('invalid-config', `github_owners.${owner} must be one of: ${ORGS.join(', ')}`);
      }
      owners[owner.toLowerCase()] = org;
    }
  }

  const channels: DiscordChannel[] = [];
  if (Array.isArray(discord['channels'])) {
    for (const entry of discord['channels'] as unknown[]) {
      if (!isRecord(entry)) continue;
      const id = text(entry['id']);
      if (id === null) continue;
      channels.push({ id, name: text(entry['name']) ?? id });
    }
  }

  const days = scan['days'];
  return {
    github_login: text(me['github']),
    github_owners: owners,
    discord_user_id: text(me['discord_id']),
    discord_guild_id: text(discord['guild_id']),
    discord_channels: channels,
    notes_inbox: text(notes['inbox']),
    scan_root: text(scan['root']) ?? DEFAULT_CONFIG.scan_root,
    scan_author: text(scan['author']),
    scan_days: typeof days === 'number' && days > 0 ? days : DEFAULT_CONFIG.scan_days,
    automatic_sources: stringList(sources['automatic'], DEFAULT_CONFIG.automatic_sources),
    manual_sources: stringList(sources['manual'], DEFAULT_CONFIG.manual_sources),
  };
}

export function readYaml(path: string): unknown {
  if (!existsSync(path)) return null;
  try {
    return parse(readFileSync(path, 'utf8')) as unknown;
  } catch (error) {
    throw new CosError('invalid-yaml', `${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
