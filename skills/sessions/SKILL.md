---
name: sessions
description: Keep the registry of the user's long-lived Claude sessions (one per task group) and route questions and tasks to the session that owns the topic. Use for /sessions, "which session has X", "ask the sessions", "check it with the sessions", "hand this to the CRM session", and whenever the status of work is asked for.
argument-hint: "[refresh | <topic>]"
allowed-tools: Bash(cos:*) Read Edit
---

# /sessions — the orchestrator's map of live sessions

The user runs one long-lived Claude session per task group and does not close them. This session is the orchestrator: it knows which session owns what, asks them for status, and passes tasks and answers to them. The registry is `sessions.yaml` in the board folder.

## Registry

One entry per session: `name` (as ListAgents shows it), `org`, `owns`, `repo`, `open`, `waiting_on_user`, and `finished: true` when it can be closed. Session names are often misleading, so route by `owns`, never by name.

## Refresh (`/sessions refresh`, and at the start of `/gm` when the file is older than a day)

1. ListAgents. Compare with the registry: new sessions, sessions that are gone, sessions already known.
2. Send every listed session one read-only question: what org, what task group it owns, which repo or folder, what is still open (PR or branch), and what is waiting on the user. Say plainly: answer from what you already know, run and change nothing.
3. Rewrite `sessions.yaml` from the answers. Remove sessions that are gone. Keep entries short: one line per open thing, no chat text, no secrets.
4. Show the user one screen: per org, each session with what it owns and what it is waiting on from them. List finished sessions separately as safe to close.

## Asking about work

When the user asks whether something is done, or to check something:

1. Find the owning session in the registry by topic. If none owns it, say so; do not guess.
2. Ask that session directly, read-only, and at the same time check what can be checked without it (PR state, what is on the release branch).
3. Report the session's answer next to what you verified yourself, and say which is which. A commit being an ancestor of a branch is not proof of release when releases are cherry-picked: compare the content.
4. Update the entry's `open` and `waiting_on_user`, and add a one-line `cos note` on the board item.

## Handing over a task or an answer

- A board item that belongs to a session's task group goes to that session, not to a new one. Send: the item id, the ask in one sentence, the source link, what done means, and that anything about scope, schema, new dependencies or anything outward-facing comes back to the user first.
- A session that needs the user sends its question here with a recommendation and options; add it with `cos decide add` (see the decide skill) instead of keeping it in `waiting_on_user`.
- When the user answers, record it with `cos decide answer` and pass the answer on in the user's own words.
- Build work starts only after the user says so for that task. A status question never needs permission.
- Never ask a session to do something that was refused or blocked here.
- Leave a busy session alone unless the user names it.

## Rules that always apply

- Never send a message on any channel. Draft it, show it, and let the user send it. Messages to the user's own Claude sessions are not channel messages.
- Item files and the registry hold one-line summaries, never chat text or secrets.
- The board folder is the path in `~/.config/cos/home` (or `$COS_HOME`). The tool is `cos` (`cos --help`).

After any change to the registry, run `cos now`: the page it writes is what other sessions read for current state.
