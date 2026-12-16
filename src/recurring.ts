/** Recurring duties: templates that produce at most one open instance each. */

import { WEEKDAYS, isoWeek, weekIndex, weekdayIndex, type ISODate, type Weekday } from './dates.ts';
import {
  CosError,
  ORGS,
  STREAMS,
  isOneOf,
  isOpen,
  isRecord,
  type Item,
  type NewItem,
  type Org,
  type Stream,
} from './model.ts';

export const CADENCES = ['weekly', 'biweekly', 'monthly'] as const;
export type Cadence = (typeof CADENCES)[number];

export interface Template {
  id: string;
  title: string;
  org: Org;
  stream: Stream | null;
  cadence: Cadence;
  /** Weekly and biweekly templates. */
  day: Weekday | null;
  /** Monthly templates, 1–28. */
  day_of_month: number | null;
  person: string | null;
}

const ID_RE = /^[a-z0-9][a-z0-9-]*$/;

export function parseTemplates(data: unknown): Template[] {
  if (data === null || data === undefined) return [];
  if (!Array.isArray(data)) throw new CosError('invalid-recurring', 'recurring.yaml must be a list');
  const seen = new Set<string>();
  return data.map((entry: unknown, index): Template => {
    const where = `recurring.yaml entry ${index + 1}`;
    if (!isRecord(entry)) throw new CosError('invalid-recurring', `${where} is not a mapping`);
    const id = entry['id'];
    if (typeof id !== 'string' || !ID_RE.test(id)) {
      throw new CosError('invalid-recurring', `${where} needs an id in kebab-case`);
    }
    if (seen.has(id)) throw new CosError('invalid-recurring', `Duplicate template id "${id}"`);
    seen.add(id);
    const title = entry['title'];
    if (typeof title !== 'string' || title.trim() === '') {
      throw new CosError('invalid-recurring', `"${id}" needs a title`);
    }
    const org = entry['org'];
    if (!isOneOf(ORGS, org)) throw new CosError('invalid-recurring', `"${id}" needs org: ${ORGS.join(' | ')}`);
    const cadence = entry['cadence'];
    if (!isOneOf(CADENCES, cadence)) {
      throw new CosError('invalid-recurring', `"${id}" needs cadence: ${CADENCES.join(' | ')}`);
    }
    const stream = entry['stream'];
    if (stream !== undefined && stream !== null && !isOneOf(STREAMS, stream)) {
      throw new CosError('invalid-recurring', `"${id}" has an unknown stream`);
    }
    const day = entry['day'];
    const dayOfMonth = entry['day_of_month'];
    if (cadence === 'monthly') {
      if (typeof dayOfMonth !== 'number' || !Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 28) {
        throw new CosError('invalid-recurring', `"${id}" is monthly and needs day_of_month between 1 and 28`);
      }
    } else if (!isOneOf(WEEKDAYS, day)) {
      throw new CosError('invalid-recurring', `"${id}" needs day: ${WEEKDAYS.join(' | ')}`);
    }
    return {
      id,
      title: title.trim(),
      org,
      stream: isOneOf(STREAMS, stream) ? stream : null,
      cadence,
      day: isOneOf(WEEKDAYS, day) ? day : null,
      day_of_month: typeof dayOfMonth === 'number' ? dayOfMonth : null,
      person: typeof entry['person'] === 'string' && entry['person'] !== '' ? entry['person'] : null,
    };
  });
}

/** Identifies the period an instance belongs to, e.g. `2026-W51`. */
export function periodKey(template: Template, date: ISODate): string {
  if (template.cadence === 'monthly') return date.slice(0, 7);
  if (template.cadence === 'biweekly') return `B${Math.floor(weekIndex(date) / 2)}`;
  const { year, week } = isoWeek(date);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** True once the template's day has arrived within the current period. */
export function isDue(template: Template, date: ISODate): boolean {
  if (template.cadence === 'monthly') {
    return template.day_of_month !== null && Number(date.slice(8, 10)) >= template.day_of_month;
  }
  if (template.day === null) return false;
  const dayReached = weekdayIndex(date) >= WEEKDAYS.indexOf(template.day);
  if (template.cadence === 'weekly') return dayReached;
  return weekIndex(date) % 2 === 0 && dayReached;
}

export function refPrefix(templateId: string): string {
  return `recurring:${templateId}:`;
}

export interface DutyPlan {
  create: NewItem[];
  /** Open instances from an earlier period that stand in for the new one. */
  carry: Item[];
}

/** Decides which duty instances to create today. Never creates a second open instance. */
export function planDuties(templates: readonly Template[], items: readonly Item[], date: ISODate): DutyPlan {
  const plan: DutyPlan = { create: [], carry: [] };
  for (const template of templates) {
    if (!isDue(template, date)) continue;
    const prefix = refPrefix(template.id);
    const ref = `${prefix}${periodKey(template, date)}`;
    const instances = items.filter((item) => item.source_ref?.startsWith(prefix) === true);
    if (instances.some((item) => item.source_ref === ref)) continue;
    const open = instances.filter(isOpen);
    if (open.length > 0) {
      plan.carry.push(...open.filter((item) => !item.carried_over));
      continue;
    }
    plan.create.push({
      org: template.org,
      stream: template.stream,
      ask: template.title,
      lane: 'mine',
      kind: 'duty',
      status: 'ready',
      source: 'recurring',
      source_ref: ref,
      requester: template.person,
      due: date,
    });
  }
  return plan;
}
