---
name: gm
description: Morning view of the chief-of-staff board — source health, what is ready per org, duties due, who to chase today, leftovers. Use for /gm, "good morning", "what's on today", "where am I".
allowed-tools: Bash(cos:*)
---

# /gm — the morning view

1. Run `cos gm --json`. It also creates duties that came due and expires the user's own stale inbox items.
2. Run `cos scan git --json` and keep only the summary and the unowned leftovers.
3. Present one screen, in this order, skipping empty sections:
   - **Sources:** the health line. If any source says FAILED or NOT READ YET, put that first and say the board may be missing things from it.
   - **Requests over five days old:** these must be scheduled or declined today.
   - **Per org** (cmm, dreamon, personal): in progress, in review, then ready. One line each.
   - **Duties today**, marking carried-over ones.
   - **Chase today:** people with overdue items, with the count. Offer `/chase`.
   - **Leftovers:** counts from the scan (uncommitted, unpushed, merged worktrees, tags with no release item), and unowned ones by name if five or fewer.
   - **Expired:** the user's own items dropped from the inbox, with how to restore one.
4. Finish with a recommendation in one sentence: which org block to open first and the three items to pick, based on due dates and what is already in progress.

5. If `sessions.yaml` in the board folder is older than a day, run the sessions skill's refresh and move every question a session holds into the queue with `cos decide add`.
6. Add a **Waiting on you** line: the count from `cos decide list --json`, the overdue count, and an offer to run `/decide`. Do not list the questions here.

Do not run intake here unless the user asks. Do not open a block.

## Rules that always apply

- Never send a message on any channel. Draft it, show it, and let the user send it.
- Never write to Slack, Discord, Viber, ClickUp or GitHub from this skill.
- Item files hold a one-line ask and a link back to the source, never the chat text. Do not paste message bodies into `--note`.
- Write drafts the way the user writes. Follow the language and register recorded in their instructions or memory; if none is recorded, match the language of the person being written to.
- If `cos` refuses a move, report the refusal as it is. Do not work around it.
- The board folder is the path in `~/.config/cos/home` (or `$COS_HOME`). The tool is `cos` (`cos --help`).
