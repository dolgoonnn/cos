/** The registry of long-lived sessions: which session owns which group of work. */

import { CosError, ORGS, isOneOf, isRecord, type Org } from './model.ts';

export interface Session {
  name: string;
  org: Org;
  owns: string;
  open: string[];
  /** Questions the session is holding for the user. */
  waiting_on_user: string[];
  finished: boolean;
}

function lines(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry: unknown): entry is string => typeof entry === 'string' && entry.trim() !== '').map((entry) => entry.trim());
}

export function parseSessions(data: unknown): Session[] {
  if (data === null || data === undefined) return [];
  if (!Array.isArray(data)) throw new CosError('invalid-sessions', 'sessions.yaml must be a list');
  return data.map((entry: unknown, index): Session => {
    if (!isRecord(entry)) throw new CosError('invalid-sessions', `Entry ${index + 1} is not a mapping`);
    const name = entry['name'];
    if (typeof name !== 'string' || name.trim() === '') throw new CosError('invalid-sessions', `Entry ${index + 1} needs a name`);
    const org = entry['org'];
    if (!isOneOf(ORGS, org)) throw new CosError('invalid-sessions', `"${name}" needs org: ${ORGS.join(' | ')}`);
    return {
      name: name.trim(),
      org,
      owns: typeof entry['owns'] === 'string' ? entry['owns'].trim() : '',
      open: lines(entry['open']),
      waiting_on_user: lines(entry['waiting_on_user']),
      finished: entry['finished'] === true,
    };
  });
}
