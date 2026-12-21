/** The people list: who can be waited on, and where each person answers. */

import { CosError, ORGS, isOneOf, isRecord, type Org } from './model.ts';

export interface Person {
  name: string;
  org: Org;
  channel: string | null;
  handle: string | null;
  aliases: string[];
  /** What the person does, in a few words. */
  role: string | null;
  /** Path of their note in the vault, relative to the vault root. */
  note: string | null;
}

function normalize(name: string): string {
  return name.trim().toLowerCase();
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

export function parsePeople(data: unknown): Person[] {
  if (data === null || data === undefined) return [];
  if (!Array.isArray(data)) throw new CosError('invalid-people', 'people.yaml must be a list');
  return data.map((entry: unknown, index): Person => {
    if (!isRecord(entry)) throw new CosError('invalid-people', `Entry ${index + 1} is not a mapping`);
    const name = entry['name'];
    if (typeof name !== 'string' || name.trim() === '') {
      throw new CosError('invalid-people', `Entry ${index + 1} needs a name`);
    }
    const org = entry['org'];
    if (!isOneOf(ORGS, org)) {
      throw new CosError('invalid-people', `"${name}" needs org: ${ORGS.join(' | ')}`);
    }
    const aliases = entry['aliases'];
    return {
      name: name.trim(),
      org,
      channel: text(entry['channel']),
      handle: text(entry['handle']),
      aliases: Array.isArray(aliases)
        ? aliases.filter((alias: unknown): alias is string => typeof alias === 'string')
        : [],
      role: text(entry['role']),
      note: text(entry['note']),
    };
  });
}

/** Finds a person by name or alias, ignoring case. */
export function findPerson(people: readonly Person[], name: string): Person | null {
  const wanted = normalize(name);
  return (
    people.find(
      (person) =>
        normalize(person.name) === wanted || person.aliases.some((alias) => normalize(alias) === wanted),
    ) ?? null
  );
}

export function toPeopleData(people: readonly Person[]): Record<string, string | string[]>[] {
  return people.map((person) => {
    const entry: Record<string, string | string[]> = { name: person.name, org: person.org };
    if (person.channel !== null) entry['channel'] = person.channel;
    if (person.handle !== null) entry['handle'] = person.handle;
    if (person.role !== null) entry['role'] = person.role;
    if (person.note !== null) entry['note'] = person.note;
    if (person.aliases.length > 0) entry['aliases'] = person.aliases;
    return entry;
  });
}
