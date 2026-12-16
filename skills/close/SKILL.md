---
name: close
description: End-of-day sweep of the chief-of-staff board — log unrecorded work, list leftovers and merged worktrees, show what is waiting, and refresh the week view. Use for /close, "wrap up", "end of day".
allowed-tools: Bash(cos:*) Bash(git log:*) Bash(git worktree list:*)
---

# /close — end of day in five minutes

1. `cos block status`. If a block is open, list what is in progress and run `cos block close`.
2. `cos scan git --json` and `cos list --json`.
3. **Unlogged work.** From the scan, list the user's tags with no release item and worktrees with commits or changes that no item owns. Propose one `cos add ... --done` (or `--kind release --status ready` for a tag whose deploy is unchecked) per piece of work, grouped so that ten commits on one fix are one item. Apply the ones the user accepts.
4. **Releases unchecked.** List `release` items still in `review`. Ask once whether each deploy was checked; `cos move <id> done` for the ones confirmed.
5. **Leftovers.** Worktrees with uncommitted changes or unpushed commits, by repo, owned ones linked to their item.
6. **Merged worktrees.** Give the count per repo and the exact `git worktree remove` commands for the ones that are merged and clean. Do not run them. The user runs them or says "remove them" for a named repo.
7. **Waiting.** `cos chase`: who has items due for a chase tomorrow.
8. On Fridays add one line per repo: how many open PRs by other people are older than two weeks.
9. If a `this-week.md` exists two folders above the board folder, rewrite only its "## Work" section from the board: per org, what was finished this week and what is ready next. Leave every other section of that file untouched.

End with three lines: done today, carried to tomorrow, waiting on others.

## Rules that always apply

- Never send a message on any channel. Draft it, show it, and let the user send it.
- Never write to Slack, Discord, Viber, ClickUp or GitHub from this skill.
- Item files hold a one-line ask and a link back to the source, never the chat text. Do not paste message bodies into `--note`.
- Write drafts the way the user writes. Follow the language and register recorded in their instructions or memory; if none is recorded, match the language of the person being written to.
- If `cos` refuses a move, report the refusal as it is. Do not work around it.
- The board folder is the path in `~/.config/cos/home` (or `$COS_HOME`). The tool is `cos` (`cos --help`).
