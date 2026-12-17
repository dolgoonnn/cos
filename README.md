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
cos intake github | discord | slack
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
| `/intake` | Read GitHub, ClickUp, Slack and Discord into the inbox |
| `/triage` | Decide the inbox in one capped sitting |
| `/gm` | Morning view: health, ready work, duties, who to chase |
| `/chase` | Who owes you what, one drafted nudge per person |
| `/block` | Open a block for one org and coordinate workers |
| `/close` | End-of-day sweep and leftovers |

## Where data lives

- **Items and settings:** the board folder. Items hold a one-line ask and a link
  to the source, never the chat text.
- **Cursors and the open block:** `~/.local/state/cos/`, outside the board.
- **The Discord bot token:** the macOS keychain, service `cos-discord-bot`.
- **The Slack user token:** the macOS keychain, service `cos-slack-user`.

## Connecting Slack and Discord

**Slack** reads as you, through search, so it sees your DMs and mentions without
joining channels. Create an app at api.slack.com/apps, add the single user token
scope `search:read`, install it to the workspace, then store the user token
(`xoxp-…`) from your clipboard:

```bash
security add-generic-password -U -s cos-slack-user -a cos -w "$(pbpaste)"
```

**Discord** reads through a bot. Create an application in the Developer Portal,
turn on the Message Content intent, invite the bot with View Channels and Read
Message History, store its token the same way under `cos-discord-bot`, and list
the server and channels in `config.yaml`:

```yaml
me:
  discord_id: "your user id"
discord:
  guild_id: "server id"
  channels:
    - { id: "channel id", name: "general" }
```

Neither token can post: the Slack scope is read-only and the bot has no send
permission.

## Tests

```bash
npm test          # node --test
npm run coverage
npm run typecheck
```

The rule modules (`rules`, `chase`, `recurring`, `ageing`, `model`, `state`) are
at 100% line coverage. The command line is covered by tests that run the real
binary against a temporary board.
