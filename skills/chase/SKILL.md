---
name: chase
description: Show who owes the user what and draft one nudge per person. Use for /chase, "who am I waiting on", "chase Sam", "follow up with everyone", "did Alex answer".
argument-hint: "[person]"
allowed-tools: Bash(cos:*)
---

# /chase — one nudge per person

1. Run `cos chase --json` and `cos people --json`.
2. Show one block per person who has overdue items (or only the named person): each item with days waiting and times chased. People with nothing overdue get one summary line.
3. For each person with overdue items, draft **one** message covering all of them, for the channel in the people list. Keep it short and concrete: what you need, and by when. No apology, no filler. Use the user's own language and register for that person.
4. An item marked `escalate` (already chased three times) is left out of the draft. For it, offer exactly three choices: call them, give it to someone else (`cos move <id> waiting --waiting-on "<other>"`), or take it back (`cos move <id> ready`).
5. Wait. After the user says a message is sent: `cos chase mark "<person>"`. This counts the nudge on every overdue item of theirs and moves the follow-up two working days on.
6. When the user says someone answered or delivered:
   - nothing left for the user → `cos move <id> done`
   - the user's turn now → `cos move <id> ready`

To add something new to the list: `cos chase add "<person>: <what>" --org <org> [--by <date>]`. Money owed to the user goes in as `--org personal --stream finance` and is never mixed into a work nudge.

## Rules that always apply

- Never send a message on any channel. Draft it, show it, and let the user send it.
- Never write to Slack, Discord, Viber, ClickUp or GitHub from this skill.
- Item files hold a one-line ask and a link back to the source, never the chat text. Do not paste message bodies into `--note`.
- Write drafts the way the user writes. Follow the language and register recorded in their instructions or memory; if none is recorded, match the language of the person being written to.
- If `cos` refuses a move, report the refusal as it is. Do not work around it.
- The board folder is the path in `~/.config/cos/home` (or `$COS_HOME`). The tool is `cos` (`cos --help`).
