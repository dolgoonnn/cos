/** The now page: the board's current state as one generated file that every session can read. */

import { chaseList } from './chase.ts';
import { addDays, type ISODate } from './dates.ts';
import { ORGS, type Item, type Org } from './model.ts';
import { isForcedQuestion, queue, type Question } from './decisions.ts';
import type { Person } from './people.ts';
import type { Session } from './sessions.ts';

export const SHIPPED_DAYS = 7;
export const READY_LIMIT = 10;

export interface NowLine {
  id: string;
  ask: string;
  due: ISODate | null;
  requester: string | null;
  pr: string | null;
}

export interface NowOrg {
  org: Org;
  doing: NowLine[];
  review: NowLine[];
  ready: NowLine[];
  /** Ready items left out of `ready` by the limit. */
  ready_more: number;
  inbox: number;
  shipped: number;
  released: number;
}

export interface NowWaiting {
  person: string;
  id: string;
  ask: string;
  days: number;
  chases: number;
  overdue: boolean;
}

export interface NowData {
  generated: string;
  today: ISODate;
  health: string;
  orgs: NowOrg[];
  waiting_on_others: NowWaiting[];
  /** Open decisions, in the order they should be answered. */
  decisions: Array<{ id: string; org: Org; question: string; recommendation: string; session: string | null; forced: boolean }>;
  /** Questions still held in the session registry and not yet in the queue. */
  waiting_on_you: Array<{ session: string; org: Org; question: string }>;
  sessions: Session[];
  people: Person[];
}

export interface NowInput {
  items: readonly Item[];
  people: readonly Person[];
  sessions: readonly Session[];
  questions: readonly Question[];
  today: ISODate;
  health: string;
  generated: string;
}

function line(item: Item): NowLine {
  return { id: item.id, ask: item.ask, due: item.due, requester: item.requester, pr: item.pr };
}

/** Dated items first, soonest first; then by id, which is by age. */
function byDue(a: Item, b: Item): number {
  if (a.due !== b.due) {
    if (a.due === null) return 1;
    if (b.due === null) return -1;
    return a.due.localeCompare(b.due);
  }
  return a.id.localeCompare(b.id);
}

export function collectNow(input: NowInput): NowData {
  const since = addDays(input.today, -SHIPPED_DAYS);
  const orgs = ORGS.map((org): NowOrg => {
    const mine = input.items.filter((item) => item.org === org);
    const pick = (status: Item['status']): Item[] => mine.filter((item) => item.status === status).sort(byDue);
    const ready = pick('ready');
    const shipped = mine.filter((item) => item.status === 'done' && item.pr !== null && item.updated > since);
    return {
      org,
      doing: pick('doing').map(line),
      review: pick('review').map(line),
      ready: ready.slice(0, READY_LIMIT).map(line),
      ready_more: Math.max(0, ready.length - READY_LIMIT),
      inbox: mine.filter((item) => item.status === 'inbox').length,
      shipped: shipped.length,
      released: shipped.filter((item) => item.version !== null).length,
    };
  });
  const waiting = chaseList(input.items, input.today).flatMap((row) =>
    row.entries.map(
      (entry): NowWaiting => ({
        person: row.person,
        id: entry.id,
        ask: entry.ask,
        days: entry.waiting_days,
        chases: entry.chases,
        overdue: entry.overdue,
      }),
    ),
  );
  const live = input.sessions.filter((session) => !session.finished);
  return {
    generated: input.generated,
    today: input.today,
    health: input.health,
    orgs,
    waiting_on_others: waiting,
    decisions: queue(input.questions, input.today).map((entry) => ({
      id: entry.id,
      org: entry.org,
      question: entry.question,
      recommendation: entry.recommendation,
      session: entry.session,
      forced: isForcedQuestion(entry, input.today),
    })),
    waiting_on_you: live.flatMap((session) =>
      session.waiting_on_user.map((question) => ({ session: session.name, org: session.org, question })),
    ),
    sessions: live,
    people: [...input.people],
  };
}

/** One line, safe inside a markdown list or table cell. */
function clean(value: string): string {
  return value.replace(/\s+/g, ' ').replace(/\|/g, '/').trim();
}

function itemRow(entry: NowLine): string {
  const parts = [clean(entry.ask)];
  if (entry.requester !== null) parts.push(`for ${clean(entry.requester)}`);
  if (entry.due !== null) parts.push(`due ${entry.due}`);
  if (entry.pr !== null) parts.push(`[PR](${entry.pr})`);
  return `- ${parts.join(' · ')} (\`${entry.id}\`)`;
}

function group(title: string, entries: readonly NowLine[]): string[] {
  return entries.length === 0 ? [] : [`**${title}**`, '', ...entries.map(itemRow), ''];
}

/** A wikilink to the person's note; the pipe is escaped because it sits in a table cell. */
function noteLink(person: Person): string {
  return person.note === null ? clean(person.name) : `[[${person.note.replace(/\.md$/, '')}\\|${clean(person.name)}]]`;
}

export function renderNow(now: NowData): string {
  const out: string[] = [
    '---',
    'type: now',
    `generated: '${now.generated}'`,
    '---',
    '# Now',
    '',
    `Written by \`cos now\` on ${now.generated}. Do not edit: it is rewritten on every run. It holds one-line asks and links, never message text.`,
    '',
    `Sources: ${now.health}`,
    '',
  ];
  for (const org of now.orgs) {
    out.push(`## ${org.org}`, '');
    out.push(...group('In progress', org.doing), ...group('In review', org.review), ...group('Ready', org.ready));
    if (org.ready_more > 0) out.push(`…and ${org.ready_more} more ready.`, '');
    out.push(
      `Inbox: ${org.inbox} to triage. Shipped in the last ${SHIPPED_DAYS} days: ${org.shipped} merged, ${org.released} of them released.`,
      '',
    );
  }
  out.push('## Waiting on others', '');
  if (now.waiting_on_others.length === 0) out.push('Nobody.', '');
  else {
    for (const entry of now.waiting_on_others) {
      const flags = [`${entry.days} days`, ...(entry.chases > 0 ? [`chased ${entry.chases}x`] : []), ...(entry.overdue ? ['follow-up due'] : [])];
      out.push(`- ${clean(entry.person)}: ${clean(entry.ask)} · ${flags.join(' · ')} (\`${entry.id}\`)`);
    }
    out.push('');
  }
  out.push('## Waiting on you', '');
  if (now.decisions.length === 0 && now.waiting_on_you.length === 0) out.push('Nothing recorded.', '');
  else {
    for (const entry of now.decisions) {
      const from = entry.session === null ? '' : ` · session "${clean(entry.session)}"`;
      out.push(`- ${entry.forced ? 'OVERDUE · ' : ''}${entry.org} · ${clean(entry.question)} Recommended: ${clean(entry.recommendation)}${from} (\`${entry.id}\`)`);
    }
    for (const entry of now.waiting_on_you) out.push(`- ${entry.org} · ${clean(entry.question)} (session "${clean(entry.session)}", no recommendation yet)`);
    out.push('');
  }
  out.push('## Sessions', '');
  if (now.sessions.length === 0) out.push('No sessions recorded.', '');
  else {
    out.push('| Session | Org | Owns | Open |', '|---|---|---|---|');
    for (const session of now.sessions) {
      out.push(`| ${clean(session.name)} | ${session.org} | ${clean(session.owns)} | ${session.open.map(clean).join('; ')} |`);
    }
    out.push('');
  }
  out.push('## People', '');
  if (now.people.length === 0) out.push('No people recorded.', '');
  else {
    out.push('| Name | Org | Role | Answers on |', '|---|---|---|---|');
    for (const person of now.people) {
      out.push(`| ${noteLink(person)} | ${person.org} | ${person.role === null ? '' : clean(person.role)} | ${person.channel ?? ''} |`);
    }
    out.push('');
  }
  return out.join('\n');
}
