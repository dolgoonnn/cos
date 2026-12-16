---
name: capture
description: Add something to the chief-of-staff board from any session — a request someone made, your own task, work already done, or something you are waiting on. Use for /capture, "put this on the board", "log this", "remind me that X asked".
argument-hint: "<what, for whom> [--done]"
allowed-tools: Bash(cos:*)
---

# /capture — put one thing on the board

Turn the user's words into exactly one `cos add` call. Do not ask questions unless the org cannot be worked out.

1. **Org.** `cmm`, `dreamon` or `personal`. Infer it from the person (their org in `cos people`) or from the repo you are in (its GitHub owner is mapped to an org under `github_owners` in the board folder's `config.yaml`). Personal items take a `--stream`: dandar, job-search, family, finance, projects, health.
2. **Lane.** Someone else asked → `--requester "<name>"` (this sets the lane to request). Otherwise it is the user's own.
3. **Kind.** `build` (code, default), `answer` (needs only a reply), `review` (someone's PR), `release`, `duty`.
4. **Ask.** One sentence written as the outcome wanted, in the user's language.
5. **Source.** `--source viber|slack|discord|manual`, and `--ref <link>` when there is a link.
6. **Urgent.** `--class expedite` only when the user says it is urgent.
7. **Due.** `--due YYYY-MM-DD` only when a date was given. Convert "Friday" to a date.

Special cases:

- **Already done** ("log that I fixed X for Kim"): add `--done`.
- **Waiting on someone** ("Sam owes me the staging database"): use `cos chase add "<person>: <what>" --org <org> [--by <date>]`. If the person is not in the list, add them first with `cos people add "<name>" --org <org>`.
- **A release you just tagged:** `--kind release --repo <repo> --version <tag> --status ready`.

Reply with the one line `cos` printed. Nothing else.

## Rules that always apply

- Never send a message on any channel. Draft it, show it, and let the user send it.
- Never write to Slack, Discord, Viber, ClickUp or GitHub from this skill.
- Item files hold a one-line ask and a link back to the source, never the chat text. Do not paste message bodies into `--note`.
- Write drafts the way the user writes. Follow the language and register recorded in their instructions or memory; if none is recorded, match the language of the person being written to.
- If `cos` refuses a move, report the refusal as it is. Do not work around it.
- The board folder is the path in `~/.config/cos/home` (or `$COS_HOME`). The tool is `cos` (`cos --help`).
