---
name: intake
description: Read the sources (GitHub, ClickUp, Slack, Discord, the phone note) since the last run and put every real ask into the chief-of-staff inbox, then print the source health line. Use for /intake, "check what came in", "run intake", and for the scheduled intake run.
allowed-tools: Bash(cos:*)
---

# /intake — read the sources, fill the inbox

Run every source below even if an earlier one fails. A failed source is recorded with `cos cursor fail <source> "<short reason>"` and never stops the run. Never advance a cursor for a source you did not read completely.

## What counts as an item

A message becomes an item only if it (a) asks the user for something, (b) is waiting on the user's answer, or (c) is the user's own question that nobody answered after two days. Status updates, greetings, bot output and conversations between other people are counted and dropped. When unsure, capture it: a missed ask costs more than an extra inbox line.

Every item is created with `cos add`, always with `--source` and `--ref <permalink>`. The same ref on an open item adds a note instead of a duplicate. The ask is one sentence in your own words. Never copy the message text.

## 1. GitHub

`cos intake github`. It reads assigned issues, review requests, mentions and the user's PRs idle with a reviewer, creates the items and records its own health. Report its summary line.

## 2. ClickUp (Dreamon)

Use the ClickUp connector. Call `clickup_get_user` for the user's id and current time, then `clickup_filter_tasks` for open tasks assigned to the user, and for overdue open tasks the user created that are assigned to someone else.

Only tasks that are waiting on the user count. Skip any task whose status means it is not: done or closed, in QA or review, rejected, or parked in a backlog.

- Assigned to the user → `cos add "<task name>" --org dreamon --source clickup --ref <task url> --requester "<creator>" [--due <date>]`
- Overdue and assigned to someone else → `cos add "<task name>" --org dreamon --source clickup --ref "<task url>#chase" --waiting-on "<assignee>" --decision delegate` (a chase proposal; it stays in the inbox until triage confirms it)

Then `cos cursor ok clickup --count <new items>`.

## 3. Slack (CMM)

Use the Slack connector's `slack_search_public_and_private`. If no Slack tools are available, run `cos cursor fail slack "connector not signed in"` and move on. Read the cursor with `cos cursor get slack` (a Unix timestamp; if empty, use three days ago). The tool's description gives the user's own Slack user id.

Run these searches, each with `after: <cursor>`, `sort: "timestamp"`, `response_format: "concise"`, `include_context: false`, following the page cursor until results run out:

1. Direct messages: `channel_types: "im,mpim"`.
2. Mentions: `keywords: ["<@USER_ID>"]`.
3. The user's own threads: `filters: "from:<@USER_ID> is:thread"`, then `slack_read_thread` only for threads with replies newer than the cursor.
4. The user's own questions: `filters: "from:<@USER_ID>"`, keeping messages that ask someone something and are more than two days old; check with `slack_read_thread` or the DM history that nobody answered.

Read a thread or its context only when one line is not enough to tell what is being asked.

- An ask → `cos add "<ask>" --org cmm --source slack --ref <permalink> --requester "<name>"`
- The user's unanswered question → `cos add "<what the user asked>" --org cmm --source slack --ref "<permalink>#chase" --waiting-on "<name>" --decision delegate`

Several messages in one DM or thread about the same thing are one item: use the permalink of the first message as the ref.

Then `cos cursor ok slack "<Unix timestamp of the newest message read>" --count <new items>`.

## 4. Discord (Dreamon)

`cos intake discord` prints new messages as JSON with a `next_cursor`. If it fails it records the failure itself; report it and move on. Apply the same rules as Slack (`from_me`, `mentions_me` and `is_reply` are provided), with `--org dreamon --source discord --ref <link>`.

Then `cos cursor ok discord '<next_cursor>' --count <new items>`.

## 5. Phone note

Skip this section when `cos health` does not list `notes`. Otherwise run `cos intake notes`. It prints the lines of the user's inbox note that are not on the board yet, each with a `ref`. If it fails it records the failure itself; report it and move on.

Every line is the user's own capture, so every line becomes an item: `cos add "<the line, tidied into one sentence>" --org <org> --source notes --ref <ref>`. Work out the org from the people and projects the line names (`cos people`); a line that names neither is `--org personal` with the closest `--stream`. A line that says someone asked for it gets `--requester "<name>"`. Never change the note itself.

Then `cos cursor ok notes --count <new items>`.

## 6. Answers to things the user is waiting on

Run `cos list --status waiting --json`. For each item whose `source_ref` or `pr` points at something you read in this run (a thread with a new reply from that person, a merged PR, a closed task), add `cos note <id> "answer seen: <link>"`. Do not move it: triage confirms it.

## 7. Report

Run `cos health` and print its line first, then the count of new items per source. Nothing else.

## Rules that always apply

- Never send a message on any channel. Draft it, show it, and let the user send it.
- Never write to Slack, Discord, Viber, ClickUp or GitHub from this skill.
- Item files hold a one-line ask and a link back to the source, never the chat text. Do not paste message bodies into `--note`.
- Write drafts the way the user writes. Follow the language and register recorded in their instructions or memory; if none is recorded, match the language of the person being written to.
- If `cos` refuses a move, report the refusal as it is. Do not work around it.
- The board folder is the path in `~/.config/cos/home` (or `$COS_HOME`). The tool is `cos` (`cos --help`).
