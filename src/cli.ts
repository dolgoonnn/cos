/** `cos` command line. Thin glue: every rule lives in the modules it calls. */

import { existsSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { stringify } from 'yaml';
import { expireStale, isForced, triageBatch } from './ageing.ts';
import { chaseList, markChased, markPersonChased, type PersonRow } from './chase.ts';
import { parseConfig, readYaml, resolvePaths, expandHome, type Config, type Paths } from './config.ts';
import { addDays, isISODate, localToday, type ISODate } from './dates.ts';
import { fetchMessages, parseCursor, readToken } from './discord.ts';
import { scanGit, summarizeScan } from './gitscan.ts';
import { fetchCandidates } from './github.ts';
import { readNote } from './notes.ts';
import { QuestionStore, closeQuestion, findOpenDuplicate, isForcedQuestion, queue, type Question } from './decisions.ts';
import { collectNow, renderNow } from './now.ts';
import { parseSessions } from './sessions.ts';
import { fetchMergedPrs, planShipped, releaseLabel, releasesToMark } from './shipped.ts';
import {
  CLASSES,
  CosError,
  DECISIONS,
  KINDS,
  LANES,
  ORGS,
  SOURCES,
  STATUSES,
  STREAMS,
  buildItem,
  isOneOf,
  isOpen,
  type Item,
  type NewItem,
  type Org,
  type Status,
} from './model.ts';
import { findPerson, parsePeople, toPeopleData, type Person } from './people.ts';
import { parseTemplates, planDuties } from './recurring.ts';
import { admitItem, checkPlacement, moveItem, openBlock, type BoardContext, type ItemPatch } from './rules.ts';
import {
  healthLine,
  loadBlock,
  loadCursors,
  recordFailure,
  recordSuccess,
  saveBlock,
  saveCursors,
  sourceHealth,
} from './state.ts';
import { ItemStore, appendNote, findAnyByRef, findOpenByRef } from './store.ts';

const OPTIONS = {
  org: { type: 'string' },
  lane: { type: 'string' },
  kind: { type: 'string' },
  class: { type: 'string' },
  status: { type: 'string' },
  requester: { type: 'string' },
  source: { type: 'string' },
  ref: { type: 'string' },
  due: { type: 'string' },
  stream: { type: 'string' },
  'waiting-on': { type: 'string' },
  'follow-up': { type: 'string' },
  by: { type: 'string' },
  repo: { type: 'string' },
  worktree: { type: 'string' },
  pr: { type: 'string' },
  version: { type: 'string' },
  note: { type: 'string' },
  decision: { type: 'string' },
  reason: { type: 'string' },
  count: { type: 'string' },
  channel: { type: 'string' },
  handle: { type: 'string' },
  role: { type: 'string' },
  recommend: { type: 'string' },
  option: { type: 'string', multiple: true },
  session: { type: 'string' },
  item: { type: 'string' },
  all: { type: 'boolean' },
  page: { type: 'string' },
  alias: { type: 'string', multiple: true },
  date: { type: 'string' },
  limit: { type: 'string' },
  json: { type: 'boolean' },
  triage: { type: 'boolean' },
  done: { type: 'boolean' },
  'dry-run': { type: 'boolean' },
  since: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const;

type Flags = ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>['values'];

const HELP = `cos — chief-of-staff board

  cos add "<ask>" --org <org> [--lane request|mine] [--kind build|answer|review|release|duty]
          [--class expedite] [--requester <name>] [--source <source>] [--ref <url>] [--due <date>]
          [--stream <stream>] [--status inbox|ready|waiting|done | --done]
          [--waiting-on <person> --follow-up <date>] [--repo <r>] [--version <v>] [--note <text>]
  cos list [--status <s>] [--org <o>] [--kind <k>] [--triage] [--json]
  cos show <id>
  cos move <id> <status> [--waiting-on <person>] [--follow-up <date>] [--decision <d>]
          [--repo <r>] [--worktree <w>] [--pr <url>] [--version <v>] [--reason <text>]
  cos set <id> [--due <date>] [--class <c>] [--kind <k>] [--lane <l>] [--requester <name>] [--stream <s>]
  cos note <id> "<text>"
  cos chase [list] [--json]
  cos chase add "<person>: <what>" --org <org> [--by <date>] [--stream <s>]
  cos chase mark <person|id>
  cos duties [--date <date>]
  cos age
  cos block open <org> | close | status
  cos people [list] | add "<name>" --org <org> [--channel <c>] [--handle <h>] [--alias <a>]... [--role <r>] [--page <vault path>]
  cos people set "<name>" [--org <org>] [--channel <c>] [--handle <h>] [--role <r>] [--page <vault path>]
  cos now [--dry-run]
  cos decide [list] [--org <org>] [--all] [--json]
  cos decide add "<question>" --org <org> --recommend "<text>" [--option <o>]... [--session <name>] [--item <id>]
  cos decide answer <id> "<answer>" | drop <id> "<reason>"
  cos cursor ok <source> [<cursor>] [--count <n>] | fail <source> "<reason>" | get <source>
  cos health
  cos gm [--json]
  cos intake github [--dry-run] | discord | notes | shipped [--since <date>] [--dry-run]
  cos scan git [--json]

Statuses: ${STATUSES.join(', ')}
Orgs: ${ORGS.join(', ')}`;

interface Board {
  paths: Paths;
  store: ItemStore;
  items: Item[];
  people: Person[];
  config: Config;
  today: ISODate;
  context: BoardContext;
}

function loadBoard(flags: Flags): Board {
  const paths = resolvePaths(process.env);
  const store = new ItemStore(paths.items);
  const { items, problems } = store.load();
  for (const problem of problems) process.stderr.write(`warning: skipped ${problem.file}: ${problem.message}\n`);
  const people = parsePeople(readYaml(paths.people));
  const today = dateFlag(flags.date, 'date') ?? process.env['COS_TODAY'] ?? localToday();
  if (!isISODate(today)) throw new CosError('bad-date', 'COS_TODAY must be YYYY-MM-DD');
  return {
    paths,
    store,
    items,
    people,
    config: parseConfig(readYaml(paths.config)),
    today,
    context: { items, block: loadBlock(paths.block), people, today },
  };
}

function dateFlag(value: string | undefined, name: string): ISODate | null {
  if (value === undefined) return null;
  if (!isISODate(value)) throw new CosError('bad-date', `--${name} must be YYYY-MM-DD`);
  return value;
}

function enumFlag<T extends string>(value: string | undefined, name: string, list: readonly T[]): T | undefined {
  if (value === undefined) return undefined;
  if (!isOneOf(list, value)) throw new CosError('bad-flag', `--${name} must be one of: ${list.join(', ')}`);
  return value;
}

function need(value: string | undefined, what: string): string {
  if (value === undefined || value.trim() === '') throw new CosError('usage', `Missing ${what}. See: cos --help`);
  return value;
}

function line(item: Item): string {
  const urgent = item.class === 'expedite' ? '!' : '';
  const due = item.due === null ? '' : ` (due ${item.due})`;
  const who = item.requester === null ? '' : ` — ${item.requester}`;
  return `${item.id}  ${item.status.padEnd(7)}  ${item.org}/${item.kind}${urgent}  ${item.ask}${due}${who}`;
}

/** The fields worth seeing on one item, skipping the empty ones. */
function details(item: Item): string[] {
  const rows: Array<[string, string | null]> = [
    ['source', item.source_ref === null ? item.source : `${item.source}  ${item.source_ref}`],
    ['decision', item.decision],
    ['waiting on', item.waiting_on === null ? null : `${item.waiting_on}, follow up ${item.follow_up ?? 'not set'}, chased ${item.chases}x`],
    ['repo', item.repo === null ? null : [item.repo, item.worktree, item.version].filter((part) => part !== null).join('  ')],
    ['pr', item.pr],
    ['dropped', item.dropped_reason],
  ];
  return rows.flatMap(([label, value]) => (value === null ? [] : [`  ${label}: ${value}`]));
}

function print(flags: Flags, data: unknown, textOutput: string): void {
  process.stdout.write(flags.json === true ? `${JSON.stringify(data, null, 2)}\n` : `${textOutput}\n`);
}

function patchFromFlags(flags: Flags): ItemPatch {
  const patch: ItemPatch = {};
  const followUp = dateFlag(flags['follow-up'] ?? flags.by, 'follow-up');
  const due = dateFlag(flags.due, 'due');
  const decision = enumFlag(flags.decision, 'decision', DECISIONS);
  if (flags['waiting-on'] !== undefined) patch.waiting_on = flags['waiting-on'];
  if (followUp !== null) patch.follow_up = followUp;
  if (due !== null) patch.due = due;
  if (decision !== undefined) patch.decision = decision;
  if (flags.repo !== undefined) patch.repo = flags.repo;
  if (flags.worktree !== undefined) patch.worktree = flags.worktree;
  if (flags.pr !== undefined) patch.pr = flags.pr;
  if (flags.version !== undefined) patch.version = flags.version;
  if (flags.reason !== undefined) patch.dropped_reason = flags.reason;
  return patch;
}

/** Creates an item after the board rules accept it. */
function createItem(board: Board, input: NewItem): Item {
  const created = board.store.create(board.today, (id) => admitItem(buildItem(id, input, board.today), board.context));
  board.items.push(created);
  return created;
}

function newItemFromFlags(flags: Flags, ask: string): NewItem {
  const org = enumFlag(need(flags.org, '--org'), 'org', ORGS);
  if (org === undefined) throw new CosError('usage', 'Missing --org');
  const status = flags.done === true ? 'done' : enumFlag(flags.status, 'status', STATUSES);
  const input: NewItem = { org, ask };
  const lane = enumFlag(flags.lane, 'lane', LANES);
  const kind = enumFlag(flags.kind, 'kind', KINDS);
  const itemClass = enumFlag(flags.class, 'class', CLASSES);
  const source = enumFlag(flags.source, 'source', SOURCES);
  const stream = enumFlag(flags.stream, 'stream', STREAMS);
  const decision = enumFlag(flags.decision, 'decision', DECISIONS);
  const due = dateFlag(flags.due, 'due');
  const followUp = dateFlag(flags['follow-up'] ?? flags.by, 'follow-up');
  if (lane !== undefined) input.lane = lane;
  else if (flags.requester !== undefined) input.lane = 'request';
  if (kind !== undefined) input.kind = kind;
  if (itemClass !== undefined) input.class = itemClass;
  if (status !== undefined) input.status = status;
  if (source !== undefined) input.source = source;
  if (stream !== undefined) input.stream = stream;
  if (decision !== undefined) input.decision = decision;
  if (due !== null) input.due = due;
  if (followUp !== null) input.follow_up = followUp;
  if (flags.requester !== undefined) input.requester = flags.requester;
  if (flags.ref !== undefined) input.source_ref = flags.ref;
  if (flags['waiting-on'] !== undefined) input.waiting_on = flags['waiting-on'];
  if (flags.repo !== undefined) input.repo = flags.repo;
  if (flags.worktree !== undefined) input.worktree = flags.worktree;
  if (flags.pr !== undefined) input.pr = flags.pr;
  if (flags.version !== undefined) input.version = flags.version;
  if (flags.note !== undefined) input.body = `- ${localToday()}: ${flags.note.trim()}`;
  return input;
}

function cmdAdd(flags: Flags, args: string[]): void {
  const board = loadBoard(flags);
  const ask = need(args[0], 'the ask text');
  if (flags.ref !== undefined) {
    const existing = findOpenByRef(board.items, flags.ref);
    if (existing !== null) {
      const updated = appendNote(existing, flags.note ?? `Seen again: ${ask}`, board.today);
      board.store.save(updated);
      print(flags, { id: existing.id, duplicate: true }, `${existing.id} already tracks this source; note added`);
      return;
    }
  }
  const created = createItem(board, newItemFromFlags(flags, ask));
  print(flags, { id: created.id, duplicate: false, item: created }, line(created));
}

function cmdList(flags: Flags): void {
  const board = loadBoard(flags);
  const status = enumFlag(flags.status, 'status', STATUSES);
  const org = enumFlag(flags.org, 'org', ORGS);
  const kind = enumFlag(flags.kind, 'kind', KINDS);
  if (flags.triage === true) {
    const limit = flags.limit === undefined ? undefined : Number(flags.limit);
    const batch = triageBatch(board.items, board.today, limit);
    const rows = batch.items.map((item) => ({ ...item, forced: isForced(item, board.today) }));
    const textOutput = [
      ...rows.map((row) => `${row.forced ? 'OVERDUE ' : ''}${line(row)}`),
      batch.rolledOver > 0 ? `(${batch.rolledOver} more roll over to the next sitting)` : '',
    ]
      .filter((entry) => entry !== '')
      .join('\n');
    print(flags, { items: rows, rolled_over: batch.rolledOver }, textOutput === '' ? 'Inbox is empty' : textOutput);
    return;
  }
  const rows = board.items.filter(
    (item) =>
      (status === undefined ? isOpen(item) : item.status === status) &&
      (org === undefined || item.org === org) &&
      (kind === undefined || item.kind === kind),
  );
  print(flags, rows, rows.length === 0 ? 'Nothing' : rows.map(line).join('\n'));
}

function cmdShow(flags: Flags, args: string[]): void {
  const board = loadBoard(flags);
  const item = board.store.get(need(args[0], 'an item id'));
  print(flags, item, [line(item), ...details(item), item.body].filter((row) => row !== '').join('\n'));
}

function cmdMove(flags: Flags, args: string[]): void {
  const board = loadBoard(flags);
  const item = board.store.get(need(args[0], 'an item id'));
  const to = enumFlag(need(args[1], 'a status'), 'status', STATUSES);
  if (to === undefined) throw new CosError('usage', 'Missing status');
  const moved = moveItem(item, to, board.context, patchFromFlags(flags));
  board.store.save(flags.note === undefined ? moved : appendNote(moved, flags.note, board.today));
  print(flags, moved, line(moved));
}

function cmdSet(flags: Flags, args: string[]): void {
  const board = loadBoard(flags);
  const item = board.store.get(need(args[0], 'an item id'));
  const next: Item = { ...item, ...patchFromFlags(flags), updated: board.today };
  const itemClass = enumFlag(flags.class, 'class', CLASSES);
  const kind = enumFlag(flags.kind, 'kind', KINDS);
  const lane = enumFlag(flags.lane, 'lane', LANES);
  const stream = enumFlag(flags.stream, 'stream', STREAMS);
  if (itemClass !== undefined) next.class = itemClass;
  if (kind !== undefined) next.kind = kind;
  if (lane !== undefined) next.lane = lane;
  if (stream !== undefined) next.stream = stream;
  if (flags.requester !== undefined) next.requester = flags.requester;
  if (next.org !== 'personal' && next.stream !== null) {
    throw new CosError('stream-is-personal', 'Only personal items have a stream');
  }
  const context: BoardContext = { ...board.context, items: board.items.filter((other) => other.id !== item.id) };
  const checked = checkPlacement(next, context);
  board.store.save(checked);
  print(flags, checked, line(checked));
}

function cmdNote(flags: Flags, args: string[]): void {
  const board = loadBoard(flags);
  const item = board.store.get(need(args[0], 'an item id'));
  board.store.save(appendNote(item, need(args[1], 'the note text'), board.today));
  print(flags, { id: item.id }, `${item.id} noted`);
}

function chaseText(rows: PersonRow[]): string {
  if (rows.length === 0) return 'Nobody owes you anything';
  return rows
    .map((row) => {
      const head = `${row.person} — ${row.entries.length} waiting, ${row.overdue} to chase${row.escalate > 0 ? `, ${row.escalate} at the limit` : ''}`;
      const entries = row.entries.map((entry) => {
        const flag = entry.escalate ? 'LIMIT ' : entry.overdue ? 'CHASE ' : '      ';
        return `  ${flag}${entry.id}  ${entry.org}  ${entry.waiting_days}d waiting, chased ${entry.chases}x, follow up ${entry.follow_up ?? '-'}  ${entry.ask}`;
      });
      return [head, ...entries].join('\n');
    })
    .join('\n');
}

function cmdChase(flags: Flags, args: string[]): void {
  const board = loadBoard(flags);
  const action = args[0] ?? 'list';
  if (action === 'list') {
    const rows = chaseList(board.items, board.today);
    print(flags, rows, chaseText(rows));
    return;
  }
  if (action === 'add') {
    const spec = need(args[1], '"<person>: <what>"');
    const split = spec.indexOf(':');
    if (split < 1) throw new CosError('usage', 'Write it as "<person>: <what you are waiting for>"');
    const input = newItemFromFlags(flags, spec.slice(split + 1).trim());
    input.status = 'waiting';
    input.waiting_on = spec.slice(0, split).trim();
    input.decision = 'delegate';
    const created = createItem(board, input);
    print(flags, created, `${line(created)}\n  waiting on ${created.waiting_on}, follow up ${created.follow_up}`);
    return;
  }
  if (action === 'mark') {
    const target = need(args[1], 'a person or an item id');
    const person = findPerson(board.people, target);
    if (person === null) {
      const chased = markChased(board.store.get(target), board.today);
      board.store.save(chased);
      print(flags, { chased: [chased.id], at_limit: [] }, `${chased.id} chased ${chased.chases}x, follow up ${chased.follow_up}`);
      return;
    }
    const result = markPersonChased(board.items, person.name, board.today);
    for (const item of result.chased) board.store.save(item);
    const textOutput = [
      result.chased.length === 0
        ? `${person.name} has nothing due for a chase today`
        : `${person.name}: ${result.chased.length} item(s) chased, next follow up ${result.chased[0]?.follow_up}`,
      ...result.atLimit.map(
        (item) => `  ${item.id} was already chased ${item.chases} times — call, reassign or take it back`,
      ),
    ].join('\n');
    print(flags, { chased: result.chased.map((item) => item.id), at_limit: result.atLimit.map((item) => item.id) }, textOutput);
    return;
  }
  throw new CosError('usage', `Unknown chase action "${action}"`);
}

interface DutyRun {
  created: Item[];
  carried: Item[];
}

function runDuties(board: Board): DutyRun {
  const templates = parseTemplates(readYaml(board.paths.recurring));
  const plan = planDuties(templates, board.items, board.today);
  const created = plan.create.map((input) => createItem(board, input));
  const carried = plan.carry.map((item): Item => ({ ...item, carried_over: true, updated: board.today }));
  for (const item of carried) board.store.save(item);
  return { created, carried };
}

function runAgeing(board: Board): { expired: Item[]; forced: Item[] } {
  const expired = expireStale(board.items, board.today);
  for (const item of expired) board.store.save(item);
  return { expired, forced: board.items.filter((item) => isForced(item, board.today)) };
}

function cmdDuties(flags: Flags): void {
  const board = loadBoard(flags);
  const run = runDuties(board);
  const textOutput = [
    ...run.created.map((item) => `new      ${line(item)}`),
    ...run.carried.map((item) => `carried  ${line(item)}`),
  ].join('\n');
  print(flags, run, textOutput === '' ? 'No duties due' : textOutput);
}

function cmdAge(flags: Flags): void {
  const board = loadBoard(flags);
  const run = runAgeing(board);
  const textOutput = [
    ...run.expired.map((item) => `expired  ${line(item)}`),
    ...run.forced.map((item) => `overdue  ${line(item)}`),
  ].join('\n');
  print(flags, run, textOutput === '' ? 'Nothing stale in the inbox' : textOutput);
}

function cmdBlock(flags: Flags, args: string[]): void {
  const paths = resolvePaths(process.env);
  const current = loadBlock(paths.block);
  const action = args[0] ?? 'status';
  if (action === 'status') {
    print(flags, current, current === null ? 'No block open' : `${current.org} block open since ${current.opened}`);
    return;
  }
  if (action === 'close') {
    saveBlock(paths.block, null);
    print(flags, null, current === null ? 'No block was open' : `${current.org} block closed`);
    return;
  }
  if (action === 'open') {
    const org: Org | undefined = enumFlag(need(args[1], 'an org'), 'org', ORGS);
    if (org === undefined) throw new CosError('usage', 'Missing org');
    const block = openBlock(current, org, new Date().toISOString());
    saveBlock(paths.block, block);
    print(flags, block, `${org} block open`);
    return;
  }
  throw new CosError('usage', `Unknown block action "${action}"`);
}

function cmdPeople(flags: Flags, args: string[]): void {
  const paths = resolvePaths(process.env);
  const people = parsePeople(readYaml(paths.people));
  if ((args[0] ?? 'list') === 'list') {
    print(
      flags,
      people,
      people.length === 0
        ? 'No people yet'
        : people.map((person) => `${person.name}  ${person.org}  ${person.channel ?? '-'}  ${person.handle ?? ''}${person.role === null ? '' : `  ${person.role}`}`.trimEnd()).join('\n'),
    );
    return;
  }
  if (args[0] === 'set') {
    const current = findPerson(people, need(args[1], 'a name'));
    if (current === null) throw new CosError('unknown-person', `"${args[1]}" is not in the people list`);
    const next: Person = {
      ...current,
      org: enumFlag(flags.org, 'org', ORGS) ?? current.org,
      channel: flags.channel ?? current.channel,
      handle: flags.handle ?? current.handle,
      role: flags.role ?? current.role,
      note: flags.page ?? current.note,
    };
    writeFileSync(paths.people, stringify(toPeopleData(people.map((person) => (person === current ? next : person)))));
    print(flags, next, `${next.name} updated`);
    return;
  }
  if (args[0] !== 'add') throw new CosError('usage', `Unknown people action "${args[0]}"`);
  const name = need(args[1], 'a name');
  const org = enumFlag(need(flags.org, '--org'), 'org', ORGS);
  if (org === undefined) throw new CosError('usage', 'Missing --org');
  if (findPerson(people, name) !== null) throw new CosError('duplicate-person', `"${name}" is already in the list`);
  const person: Person = {
    name: name.trim(),
    org,
    channel: flags.channel ?? null,
    handle: flags.handle ?? null,
    aliases: flags.alias ?? [],
    role: flags.role ?? null,
    note: flags.page ?? null,
  };
  writeFileSync(paths.people, stringify(toPeopleData([...people, person])));
  print(flags, person, `${person.name} added`);
}

function cmdCursor(flags: Flags, args: string[]): void {
  const paths = resolvePaths(process.env);
  const cursors = loadCursors(paths.cursors);
  const action = need(args[0], 'ok | fail | get');
  const source = need(args[1], 'a source name');
  const now = new Date().toISOString();
  if (action === 'get') {
    const state = cursors[source] ?? null;
    print(flags, state, state?.cursor ?? '');
    return;
  }
  if (action === 'ok') {
    const count = flags.count === undefined ? 0 : Number(flags.count);
    if (!Number.isInteger(count) || count < 0) throw new CosError('bad-flag', '--count must be a whole number');
    saveCursors(paths.cursors, recordSuccess(cursors, source, now, count, args[2] ?? null));
    print(flags, { source, ok: true }, `${source} ok (${count} new)`);
    return;
  }
  if (action === 'fail') {
    saveCursors(paths.cursors, recordFailure(cursors, source, now, need(args[2], 'the reason')));
    print(flags, { source, ok: false }, `${source} FAILED recorded; cursor not moved`);
    return;
  }
  throw new CosError('usage', `Unknown cursor action "${action}"`);
}

function health(board: Board): { rows: ReturnType<typeof sourceHealth>; line: string } {
  const rows = sourceHealth(loadCursors(board.paths.cursors), board.config.automatic_sources, board.config.manual_sources);
  return { rows, line: healthLine(rows) };
}

function cmdHealth(flags: Flags): void {
  const result = health(loadBoard(flags));
  print(flags, result.rows, result.line);
}

function cmdGm(flags: Flags): void {
  const board = loadBoard(flags);
  const duties = runDuties(board);
  const ageing = runAgeing(board);
  const items = board.store.load().items;
  const sources = health(board);
  const chase = chaseList(items, board.today).filter((row) => row.overdue > 0 || row.escalate > 0);
  const orgs = ORGS.map((org) => {
    const mine = items.filter((item) => item.org === org);
    const byStatus = (status: Status): Item[] => mine.filter((item) => item.status === status);
    return {
      org,
      inbox: byStatus('inbox').length,
      ready: byStatus('ready'),
      doing: byStatus('doing'),
      review: byStatus('review'),
      waiting: byStatus('waiting').length,
    };
  });
  const dueToday = items.filter((item) => isOpen(item) && item.due !== null && item.due <= board.today && item.kind !== 'duty');
  const summary = {
    today: board.today,
    health: sources.rows,
    health_line: sources.line,
    block: board.context.block,
    orgs,
    duties_today: items.filter((item) => item.kind === 'duty' && isOpen(item)),
    duties_created: duties.created.map((item) => item.id),
    due_or_overdue: dueToday,
    chase_today: chase,
    expired: ageing.expired,
    overdue_requests: ageing.forced,
  };
  const section = (title: string, rows: string[]): string[] => (rows.length === 0 ? [] : [`\n${title}`, ...rows.map((row) => `  ${row}`)]);
  const textOutput = [
    `${board.today} · ${sources.line}`,
    board.context.block === null ? 'No block open' : `${board.context.block.org} block open`,
    ...orgs.flatMap((entry) =>
      section(
        `${entry.org.toUpperCase()} — inbox ${entry.inbox}, ready ${entry.ready.length}, in progress ${entry.doing.length}, in review ${entry.review.length}, waiting ${entry.waiting}`,
        [...entry.doing, ...entry.review, ...entry.ready].map(line),
      ),
    ),
    ...section('DUTIES', summary.duties_today.map((item) => `${item.carried_over ? '(carried over) ' : ''}${line(item)}`)),
    ...section('DUE OR OVERDUE', dueToday.map(line)),
    ...section('CHASE TODAY', chase.map((row) => `${row.person}: ${row.overdue} to chase${row.escalate > 0 ? `, ${row.escalate} at the limit` : ''}`)),
    ...section('REQUESTS OVER 5 DAYS OLD — schedule or decline', ageing.forced.map(line)),
    ...section('EXPIRED FROM YOUR INBOX — "cos move <id> inbox" restores', ageing.expired.map(line)),
  ].join('\n');
  print(flags, summary, textOutput);
}

async function cmdIntake(flags: Flags, args: string[]): Promise<void> {
  const board = loadBoard(flags);
  const source = need(args[0], 'github | discord | notes | shipped');
  const now = new Date().toISOString();
  const cursors = loadCursors(board.paths.cursors);

  if (source === 'github') {
    let candidates: ReturnType<typeof fetchCandidates>;
    try {
      candidates = fetchCandidates(board.config, board.today);
    } catch (error) {
      const reason = error instanceof Error ? (error.message.split('\n')[0] ?? 'gh failed') : 'gh failed';
      if (flags['dry-run'] !== true) saveCursors(board.paths.cursors, recordFailure(cursors, 'github', now, reason));
      throw new CosError('intake-failed', `GitHub intake failed: ${reason}`);
    }
    const fresh = candidates.items.filter(
      (input) => input.source_ref !== undefined && input.source_ref !== null && findAnyByRef(board.items, input.source_ref) === null,
    );
    if (flags['dry-run'] === true) {
      print(flags, { would_create: fresh, unmapped: candidates.unmapped }, fresh.map((input) => `${input.org}/${input.kind}  ${input.ask}`).join('\n') || 'Nothing new');
      return;
    }
    const created = fresh.map((input) => createItem(board, input));
    saveCursors(board.paths.cursors, recordSuccess(cursors, 'github', now, created.length, null));
    const textOutput = [
      `github ok (${created.length} new, ${candidates.items.length - fresh.length} already on the board)`,
      ...created.map(line),
      ...(candidates.unmapped.length > 0 ? [`Skipped repos with no org in config.yaml: ${candidates.unmapped.join(', ')}`] : []),
    ].join('\n');
    print(flags, { created, unmapped: candidates.unmapped }, textOutput);
    return;
  }

  if (source === 'discord') {
    try {
      const result = await fetchMessages(board.config, readToken(), parseCursor(cursors['discord']?.cursor ?? null));
      // Messages go to stdout only. The caller commits the cursor with `cos cursor ok discord '<next_cursor>'`.
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Discord read failed';
      saveCursors(board.paths.cursors, recordFailure(cursors, 'discord', now, reason));
      throw new CosError('intake-failed', reason);
    }
    return;
  }
  if (source === 'shipped') {
    // Overlap one day with the last run; items are matched by pull request, so reading twice adds nothing.
    const last = cursors['shipped']?.cursor ?? null;
    const since = dateFlag(flags.since, 'since') ?? (last !== null && isISODate(last) ? addDays(last, -1) : addDays(board.today, -7));
    let plan: ReturnType<typeof planShipped>;
    try {
      plan = planShipped(board.config, fetchMergedPrs(since), board.items);
    } catch (error) {
      const reason = error instanceof Error ? (error.message.split('\n')[0] ?? 'gh failed') : 'gh failed';
      if (flags['dry-run'] !== true) saveCursors(board.paths.cursors, recordFailure(cursors, 'shipped', now, reason));
      throw new CosError('intake-failed', `Shipped-work log failed: ${reason}`);
    }
    if (flags['dry-run'] === true) {
      const rows = plan.create.map((entry) => `${entry.merged}  ${entry.input.org}  ${entry.input.ask}`);
      print(flags, plan, rows.join('\n') || 'Nothing new');
      return;
    }
    const created = plan.create.map((entry) => {
      const item = board.store.create(board.today, (id) => admitItem(buildItem(id, entry.input, entry.merged), board.context));
      board.items.push(item);
      return item;
    });
    const marked = releasesToMark(board.items, plan.releases).map(({ item, released }) => {
      const next: Item = { ...item, version: releaseLabel(released) };
      board.store.save(next);
      return next;
    });
    saveCursors(board.paths.cursors, recordSuccess(cursors, 'shipped', now, created.length, board.today));
    const textOutput = [
      `shipped ok (${created.length} logged since ${since}, ${marked.length} marked released, ${plan.known} already on the board)`,
      ...(plan.unmapped.length > 0 ? [`Skipped repos with no org in config.yaml: ${plan.unmapped.join(', ')}`] : []),
    ].join('\n');
    print(flags, { created, marked, unmapped: plan.unmapped }, textOutput);
    return;
  }

  if (source === 'notes') {
    try {
      // Lines go to stdout only. The caller creates the items and commits with `cos cursor ok notes --count <n>`.
      process.stdout.write(`${JSON.stringify(readNote(board.config.notes_inbox, board.items), null, 2)}\n`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Reading the note failed';
      saveCursors(board.paths.cursors, recordFailure(cursors, 'notes', now, reason));
      throw new CosError('intake-failed', reason);
    }
    return;
  }
  throw new CosError('usage', `Unknown intake source "${source}"`);
}

function loadQuestions(paths: Paths): { store: QuestionStore; questions: Question[] } {
  const store = new QuestionStore(paths.decisions);
  const { questions, problems } = store.load();
  for (const problem of problems) process.stderr.write(`warning: skipped decisions/${problem.file}: ${problem.message}\n`);
  return { store, questions };
}

function questionLines(entry: Question, index: number, today: ISODate): string {
  const from = [
    ...(entry.session === null ? [] : [`session "${entry.session}"`]),
    ...(entry.item === null ? [] : [entry.item]),
    `asked ${entry.asked}`,
    entry.id,
  ].join(' · ');
  return [
    `${index + 1}. [${entry.org}]${isForcedQuestion(entry, today) ? ' OVERDUE' : ''} ${entry.question}`,
    `   Recommended: ${entry.recommendation}`,
    ...(entry.options.length === 0 ? [] : [`   Options: ${entry.options.join(' / ')}`]),
    ...(entry.answer === null ? [] : [`   ${entry.status === 'dropped' ? 'Dropped' : 'Answer'}: ${entry.answer}`]),
    `   ${from}`,
  ].join('\n');
}

function cmdDecide(flags: Flags, args: string[]): void {
  const board = loadBoard(flags);
  const { store, questions } = loadQuestions(board.paths);
  const action = args[0] ?? 'list';
  if (action === 'list') {
    const org = enumFlag(flags.org, 'org', ORGS);
    const shown = (flags.all === true ? questions : queue(questions, board.today)).filter((entry) => org === undefined || entry.org === org);
    const data = shown.map((entry) => ({ ...entry, forced: isForcedQuestion(entry, board.today) }));
    print(flags, data, shown.length === 0 ? 'Nothing is waiting on a decision' : shown.map((entry, index) => questionLines(entry, index, board.today)).join('\n'));
    return;
  }
  if (action === 'add') {
    const question = need(args[1], 'a question');
    const org = enumFlag(need(flags.org, '--org'), 'org', ORGS);
    if (org === undefined) throw new CosError('usage', 'Missing --org');
    const recommendation = need(flags.recommend, '--recommend: every question needs a recommendation');
    const session = flags.session ?? null;
    const item = flags.item ?? null;
    if (item !== null && !board.items.some((entry) => entry.id === item)) throw new CosError('not-found', `No item ${item}`);
    const existing = findOpenDuplicate(questions, question, session);
    if (existing !== null) {
      print(flags, { ...existing, duplicate: true }, `${existing.id} already asks this`);
      return;
    }
    const created = store.create(board.today, { org, question, recommendation, options: flags.option ?? [], session, item });
    print(flags, created, `${created.id} added`);
    return;
  }
  if (action === 'answer' || action === 'drop') {
    const id = need(args[1], 'a decision id');
    const current = questions.find((entry) => entry.id === id);
    if (current === undefined) throw new CosError('not-found', `No decision ${id}`);
    const closed = closeQuestion(current, action === 'answer' ? 'answered' : 'dropped', need(args[2], action === 'answer' ? 'an answer' : 'a reason'), board.today);
    store.save(closed);
    // The item keeps the outcome, so the decision survives the session that asked.
    const item = closed.item === null ? undefined : board.items.find((entry) => entry.id === closed.item);
    if (item !== undefined && closed.status === 'answered') board.store.save(appendNote(item, `decided: ${closed.question} -> ${closed.answer ?? ''}`, board.today));
    print(flags, closed, `${closed.id} ${closed.status}`);
    return;
  }
  throw new CosError('usage', `Unknown decide action "${action}"`);
}

function cmdNow(flags: Flags): void {
  const board = loadBoard(flags);
  const sessions = existsSync(board.paths.sessions) ? parseSessions(readYaml(board.paths.sessions)) : [];
  const now = collectNow({
    items: board.items,
    people: board.people,
    sessions,
    questions: loadQuestions(board.paths).questions,
    today: board.today,
    health: health(board).line,
    generated: new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC',
  });
  const page = renderNow(now);
  if (flags['dry-run'] === true) {
    print(flags, now, page);
    return;
  }
  writeFileSync(board.paths.now, page);
  print(flags, now, `now page written (${now.orgs.reduce((sum, org) => sum + org.doing.length + org.ready.length + org.review.length, 0)} open items, ${now.decisions.length + now.waiting_on_you.length} waiting on you)`);
}

function cmdScan(flags: Flags, args: string[]): void {
  if (need(args[0], 'git') !== 'git') throw new CosError('usage', `Unknown scan "${args[0]}"`);
  const board = loadBoard(flags);
  const author = board.config.scan_author ?? board.config.github_login;
  if (author === null) throw new CosError('invalid-config', 'Set scan.author or me.github in config.yaml');
  const scan = scanGit(expandHome(board.config.scan_root), author, board.config.scan_days, board.today, board.items);
  const summary = summarizeScan(scan);
  const live = scan.worktrees.filter((worktree) => !worktree.merged || worktree.dirty > 0);
  const textOutput = [
    `${summary.repos} repos · ${summary.dirty} worktrees with uncommitted changes · ${summary.unpushed} with unpushed commits · ${summary.merged} already merged and clean · ${summary.untracked_tags} of your tags with no release item`,
    ...live.map(
      (worktree) =>
        `  ${worktree.item ?? 'UNOWNED'}  ${worktree.repo}  ${worktree.branch}  ${worktree.dirty} uncommitted, ${worktree.unpushed} unpushed${worktree.pushed ? '' : ', never pushed'}${worktree.merged ? ', merged' : ''}`,
    ),
    ...scan.tags.filter((tag) => tag.item === null).map((tag) => `  TAG ${tag.repo} ${tag.tag} (${tag.date}) has no release item`),
  ].join('\n');
  print(flags, { summary, ...scan }, textOutput);
}

async function main(argv: string[]): Promise<void> {
  const { values: flags, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  const [command, ...args] = positionals;
  if (flags.help === true || command === undefined || command === 'help') {
    process.stdout.write(`${HELP}\n`);
    return;
  }
  switch (command) {
    case 'add':
      return cmdAdd(flags, args);
    case 'list':
      return cmdList(flags);
    case 'show':
      return cmdShow(flags, args);
    case 'move':
      return cmdMove(flags, args);
    case 'set':
      return cmdSet(flags, args);
    case 'note':
      return cmdNote(flags, args);
    case 'chase':
      return cmdChase(flags, args);
    case 'duties':
      return cmdDuties(flags);
    case 'age':
      return cmdAge(flags);
    case 'block':
      return cmdBlock(flags, args);
    case 'people':
      return cmdPeople(flags, args);
    case 'cursor':
      return cmdCursor(flags, args);
    case 'health':
      return cmdHealth(flags);
    case 'gm':
      return cmdGm(flags);
    case 'intake':
      return cmdIntake(flags, args);
    case 'decide':
      return cmdDecide(flags, args);
    case 'now':
      return cmdNow(flags);
    case 'scan':
      return cmdScan(flags, args);
    default:
      throw new CosError('usage', `Unknown command "${command}". See: cos --help`);
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  if (error instanceof CosError) {
    process.stderr.write(`cos: ${error.message}\n`);
    process.exitCode = error.code === 'usage' ? 2 : 1;
    return;
  }
  process.stderr.write(`cos: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
