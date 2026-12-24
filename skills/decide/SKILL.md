---
name: decide
description: Show every question waiting on the user as one numbered list with a recommendation on each line, take all the answers in one message, record them and pass each to the session that asked. Use for /decide, "what needs me", "what is waiting on me", "decisions", and when the user answers a numbered list of decisions.
argument-hint: "[cmm | dreamon | personal]"
allowed-tools: Bash(cos:*) Read Edit
---

# /decide — one list, answered in one message

The user decides by exception, once a day. Sessions do not hold questions for them: every question goes into the queue with a recommendation, and this skill is the only place they are asked.

## Showing the queue

1. `cos decide list --json` (add `--org` when one was named). Items with `forced: true` have waited five working days.
2. Present one numbered list grouped by org, overdue first. Per line: the question, then **Recommended:** and the recommendation, then the options if any. Keep each to two lines. No background unless the user asks.
3. Say in one sentence how to answer: "1 yes, 2 no, 4 change to X; anything you skip stays in the queue."
4. An overdue question gets only two choices: decide now or drop it.

## Taking the answers

For each answer the user gives:

1. `cos decide answer <id> "<their answer in their own words>"`, or `cos decide drop <id> "<reason>"`. "Yes" or "ok" to a line means the recommendation: record the recommendation text as the answer.
2. If the question has a `session`, send that session the answer with the item id. An answer is not permission for build work beyond what was asked; say so in the message.
3. If the answer changes a board item (a due date, a decision, a drop), apply it with `cos move` or `cos set`.
4. Finish with `cos now` and one line: how many answered, how many left.

## Adding questions

- From a session's message: `cos decide add "<question>" --org <org> --recommend "<one sentence>" [--option <o>]... --session "<name>" [--item <id>]`. Asking twice adds nothing.
- Every question needs a recommendation. If the session gave none and you cannot make an honest one, ask the session for it before adding. Never invent a recommendation about money, contracts or people.
- A question that a rule already answers is not a question: apply the rule and note it on the item.
- Remove the same line from `waiting_on_user` in `sessions.yaml`; the queue is the one place questions live.

## Rules that always apply

- Never send a message on any channel, never merge, never release. Messages to the user's own Claude sessions are not channel messages.
- A question holds one line and a link to its item, never chat text or secrets.
- If `cos` refuses, report the refusal as it is.
- The board folder is the path in `~/.config/cos/home` (or `$COS_HOME`). The tool is `cos` (`cos --help`).
