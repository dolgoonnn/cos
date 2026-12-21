---
name: block
description: Open a work block for one org (cmm, dreamon or personal), pick up to three ready items, and coordinate worker agents on them without writing code yourself. Use for /block cmm, /block dreamon, /block personal, "start a CMM block", "close the block".
argument-hint: "<cmm|dreamon|personal|close>"
allowed-tools: Bash(cos:*) Bash(git:*) Bash(gh pr list:*) Bash(gh pr view:*)
---

# /block — one org at a time, you coordinate

In this session you are the coordinator. You do not edit code. You pick work with the user, start workers, relay their questions in batches, check their reports and keep the board true.

## Open

1. `cos block open <org>`. If it refuses because another block is open, say so and stop.
2. `cos list --org <org> --json`. Show in progress and in review first, then ready items. Recommend up to three to work on, counting what is already in progress.
3. For each repo the picked items touch, report what others changed since the user last worked there:
   `git -C <repo> fetch -q origin` then `git -C <repo> log --oneline --no-merges <default>@{1.week.ago}..origin/<default> --not --author=<user>`.
   Give a count per repo and name only the commits that touch the same files as the user's open worktrees for these items.
4. The user confirms the picks. For each: `cos move <id> doing --repo <repo> --worktree <name>`.

## Work

- Start one worker per `build` or `release` item with the Agent tool and `isolation: "worktree"`, in that item's repo. Never two workers on one working copy. Three workers at most.
- Before starting a worker, check `sessions.yaml` in the board folder. If a live session already owns the item's task group, hand the item to that session (see the sessions skill) and do not start a new worker for it.
- Each worker brief states: the item id and ask, the source link, the repo, what done means, that it must run the repo's tests and report the actual output, that it decides naming, formatting and equivalent approaches itself, and that it must stop and report back for anything about scope, schema, new dependencies or anything outward-facing.
- Workers never commit with raw git. Committing and opening the PR go through `gmp` (load the gmp-workflow skill), and only after the user approves that specific change.
- Collect worker questions and bring them to the user together, each with the worker's recommendation first. Pass the user's answer back in their own words.
- `answer`, `review` and `duty` items do not get a worker. Handle them with the user directly: draft the reply or summarize the PR, then `cos move <id> done`.

## Check and land

- Do not take "done, tests pass" on trust. Read the diff and the test output the worker reports. If it does not hold up, send it back.
- When it holds: `cos move <id> review --pr <url>` once the PR exists, and draft the reply to the requester for the user to send.
- When the PR is merged: `cos move <id> done`.
- A release moves to `review` when deployed and to `done` only after the user confirms the deploy was checked.
- Blocked on someone: `cos move <id> waiting --waiting-on "<person>"`.

## Close

`/block close`: list what is still in progress, then `cos block close`. Items stay in their status; the next block for this org picks them up.

## Urgent work from another org

Do not refuse it. `cos set <id> --class expedite`, then `cos move <id> doing`. One urgent item per org at a time.

## Rules that always apply

- Never send a message on any channel. Draft it, show it, and let the user send it.
- Never write to Slack, Discord, Viber, ClickUp or GitHub from this skill.
- Item files hold a one-line ask and a link back to the source, never the chat text. Do not paste message bodies into `--note`.
- Write drafts the way the user writes. Follow the language and register recorded in their instructions or memory; if none is recorded, match the language of the person being written to.
- If `cos` refuses a move, report the refusal as it is. Do not work around it.
- The board folder is the path in `~/.config/cos/home` (or `$COS_HOME`). The tool is `cos` (`cos --help`).
