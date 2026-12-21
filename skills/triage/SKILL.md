---
name: triage
description: Go through the chief-of-staff inbox in one capped sitting and decide each item — do, schedule, answer, delegate or decline. Use for /triage, "process my inbox", "what came in".
allowed-tools: Bash(cos:*)
---

# /triage — decide the inbox in ten minutes

1. Run `cos list --triage --json`. It returns at most 15 items, most urgent first, and `rolled_over` for the rest. Items with `forced: true` are requests older than five days.
2. Present the batch as one numbered list: org, who asked, the ask, due date, and your proposed decision with a one-clause reason. Group by org. Keep it to one screen.
3. Ask for all decisions in one go (the user can answer "1 do, 2 answer, 3 decline, rest schedule"). Do not ask item by item.
4. Apply each decision:

| Decision | Command |
|---|---|
| do | `cos move <id> ready --decision do` |
| schedule | `cos move <id> ready --decision schedule --due <date>` |
| answer | Draft the reply. After the user says it is sent: `cos move <id> done --decision answer` |
| delegate | `cos move <id> waiting --decision delegate --waiting-on "<person>" [--follow-up <date>]` and draft the hand-over message |
| decline | Draft a short decline. `cos move <id> dropped --decision decline` |

5. A **forced** item gets only two choices: schedule with a date, or decline with a drafted reply. Do not offer to leave it.
6. A chase proposal (an inbox item that already has `waiting_on`) is confirmed with `cos move <id> waiting` or dismissed with `cos move <id> dropped --reason "not needed"`.
7. If `waiting-on` names someone not in the list, add them with `cos people add` and retry. If the name is a GitHub login of a known person, tell the user to add it as an alias.
8. End with one line: how many decided, how many rolled over.

9. When the user says an item may already be done, check it the way the sessions skill describes: ask the owning session and verify what you can yourself.

Drafts go in your reply for the user to copy. Store only a one-line note on the item: `cos note <id> "reply drafted"`.

## Rules that always apply

- Never send a message on any channel. Draft it, show it, and let the user send it.
- Never write to Slack, Discord, Viber, ClickUp or GitHub from this skill.
- Item files hold a one-line ask and a link back to the source, never the chat text. Do not paste message bodies into `--note`.
- Write drafts the way the user writes. Follow the language and register recorded in their instructions or memory; if none is recorded, match the language of the person being written to.
- If `cos` refuses a move, report the refusal as it is. Do not work around it.
- The board folder is the path in `~/.config/cos/home` (or `$COS_HOME`). The tool is `cos` (`cos --help`).
