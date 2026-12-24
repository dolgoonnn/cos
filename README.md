# cos

A chief-of-staff board for one person working across several organizations with
Claude Code. Requests from chat, issues and tickets land in one place, each as a
markdown file. A small command-line tool enforces the rules; a set of Claude Code
skills does the reading, drafting and coordinating.

It never sends a message for you. It drafts, you send.

## What it does

- **One item per file.** Every request, task, review, release or recurring duty
  is a markdown file with YAML frontmatter, so it works in any notes vault and
  several sessions can write at once.
- **Limits enforced in code.** Three items in progress per org, one urgent item
  per org, one work block open at a time. The tool refuses the move instead of
  trusting discipline.
- **Chasing.** Nothing can wait on someone without a name and a follow-up date.
  `cos chase` groups what people owe you by person, one nudge covers all of a
  person's overdue items, and after three nudges it stops and makes you choose:
  call, reassign or take it back.
- **Recurring duties** generated from templates, with at most one open instance
  each, so missed weeks do not pile up.
- **An inbox that survives a bad week.** Triage is capped at 15 items. Your own
  stale items expire after five days; other people's requests never do and are
  pushed to the top instead.
- **Source health.** Every intake run records which sources were read and which
  failed. A failed source never moves its cursor, so nothing is skipped.
- **Local leftovers.** `cos scan git` finds worktrees with uncommitted changes,
  unpushed commits, branches already merged, and release tags nobody logged.

## Install

Needs Node 22.18 or later (TypeScript runs directly, there is no build step),
`git`, and `gh` for GitHub intake.

```bash
git clone https://github.com/dolgoonnn/cos.git
cd cos && npm install
ln -s "$PWD/bin/cos" ~/.local/bin/cos

# where the board lives
mkdir -p ~/.config/cos && echo '~/notes/chief-of-staff' > ~/.config/cos/home

# the Claude Code skills
for s in skills/*; do ln -s "$PWD/$s" ~/.claude/skills/"$(basename "$s")"; done
```

In the board folder, create `config.yaml`, `people.yaml` and `recurring.yaml`:

```yaml
# config.yaml
me:
  github: your-login
github_owners:          # GitHub owner -> org on the board
  some-company: cmm
  your-login: personal
scan:
  root: ~/projects
  author: your-login
notes:
  inbox: Inbox          # optional: an Apple Notes note read as the phone inbox
sources:
  automatic: [github, clickup, slack, discord, notes]
```

```yaml
# people.yaml — who you can wait on
- name: Sam
  org: dreamon
  channel: discord
  aliases: [sam-gh]
```

```yaml
# recurring.yaml
- id: weekly-review
  title: "Weekly review"
  org: personal
  cadence: weekly      # weekly | biweekly | monthly
  day: sun
```

The orgs are fixed in `src/model.ts` (`cmm`, `dreamon`, `personal`). Change
`ORGS` there to use your own.

## Commands

```
cos add "<ask>" --org <org> [--requester <name>] [--kind build|answer|review|release|duty]
cos list [--status <s>] [--org <o>] [--triage]
cos move <id> <status> [--waiting-on <person>] [--follow-up <date>] [--pr <url>]
cos chase | chase add "<person>: <what>" --org <org> | chase mark <person>
cos duties | age | gm
cos block open <org> | close | status
cos intake github | discord | notes | shipped
cos scan git
cos health
```

`cos --help` lists everything. Add `--json` to any command for machine output.

Statuses: `inbox → ready → doing → review → done`, with `waiting` and `dropped`
on the side.

## Skills

| Skill | What it does |
|---|---|
| `/capture` | Put one thing on the board from any session |
| `/decide` | One list of everything waiting on you, answered in one message |
| `/sessions` | Keep a registry of long-lived Claude sessions and route questions and tasks to the one that owns the topic |
| `/intake` | Read GitHub, ClickUp, Slack, Discord and the phone note into the inbox |
| `/triage` | Decide the inbox in one capped sitting |
| `/gm` | Morning view: health, ready work, duties, who to chase |
| `/chase` | Who owes you what, one drafted nudge per person |
| `/block` | Open a block for one org and coordinate workers |
| `/close` | End-of-day sweep and leftovers |

## Running intake on a schedule

`bin/cos-intake-run` runs the `/intake` skill in a headless Claude session and
prints one summary line per source. It allows only the `cos` command and the
read tools of the Slack and ClickUp connectors, and refuses everything else.
Schedule it with launchd or cron; it only runs while the machine is on.

```xml
<!-- ~/Library/LaunchAgents/com.cos.intake.plist -->
<key>ProgramArguments</key>
<array><string>/bin/sh</string><string>/Users/you/.local/bin/cos-intake-run</string></array>
<key>EnvironmentVariables</key>
<dict><key>COS_RUN_PATH</key><string>/path/to/node/bin</string></dict>
<key>StartCalendarInterval</key>
<array><dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>9</integer><key>Minute</key><integer>30</integer></dict></array>
```

If your connectors expose their tools under other names, list them in
`COS_RUN_TOOLS`. The log goes wherever the scheduler sends standard output.

## Recording results, not only asks

`cos intake shipped` reads your merged pull requests and adds one done item per
change, dated on the day it merged and marked as your own work. A pull request
whose title starts with `release`, `rel` or `promote` is treated as a release:
the changes it names (`#123`) get `released <date>` in their `version` field,
so the board shows what is merged and what has actually reached users. Reading
twice adds nothing. The scheduled run does this on every pass.

## The now page

`cos now` writes `now.md` in the board folder: open work per org, who you are
waiting on, what sessions are waiting on you, what shipped in the last seven
days, the session registry and the people list. It is plain code with no model,
and the scheduled run rewrites it on every pass. Point your assistant's context
file at it so every new session starts from this week. People can carry a
`role` and a `note` (the path of their page in the vault), set with
`cos people set "<name>" --role "<role>" --page <path>`.

## The decisions queue

Questions that wait on you live in `decisions/`, one small file each, and every
one carries a recommendation. `cos decide` lists them (overdue first, then per
org), `cos decide add` files one, and `cos decide answer <id> "<answer>"` closes
it and writes the outcome onto the board item it belongs to. The `/decide` skill
shows the list, takes all your answers in one message and passes each to the
session that asked.

## Capturing from a phone

Type one ask per line into the Apple Notes note named in `notes.inbox`. Intake
reads it on the Mac and turns each new line into an item. A line is taken once:
it is matched by its text, so it can stay in the note, and clearing the note is
up to you. The tool never edits the note. The first read asks macOS for
permission to control Notes.

## Where data lives

- **Items and settings:** the board folder. Items hold a one-line ask and a link
  to the source, never the chat text.
- **Cursors and the open block:** `~/.local/state/cos/`, outside the board.
- **The Discord bot token:** the macOS keychain, service `cos-discord-bot`.

## Tests

```bash
npm test          # node --test
npm run coverage
npm run typecheck
```

The rule modules (`rules`, `chase`, `recurring`, `ageing`, `model`, `state`) are
at 100% line coverage. The command line is covered by tests that run the real
binary against a temporary board.
