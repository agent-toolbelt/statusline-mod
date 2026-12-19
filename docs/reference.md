# Reference

This document holds the details of `claude-statusline-mod` that the [README](../README.md) leaves out: the chips of each
line, the layout of the chips, what the mod reads and sends, and its limitations. It calls Claude Code the client, and
it names options that the README lists under [Configuration](../README.md#configuration).

The mod draws a status line in the band above the prompt, and it fills the row of each subagent and each teammate in the
client's agent list. Both are made of chips. A chip is a short colored text for one fact, such as `cache:97%` for the
share of the last request that the prompt cache served. The mod leaves out a chip whose fact it does not have, and a
line that has no chip.

## Chips

A `│` in the comment color, with a space on each side, separates the chips of a line. Each table lists the chips that
the default layout puts on its line, from left to right in the order and with the glyphs of that layout.

The client gives the band a width in terminal cells. The mod adds up the cells of a line's chips and separators, and
while the sum is above that width it drops one chip after the other. The section of each line ends with the order of the
drops that the default layout gives.

### Line 1, the session

| Chip | Example | Shows |
| --- | --- | --- |
| `context_tokens` | `⌸ 412K/1M (41%)` | The tokens in the context, the size of the model's window and the share of the compaction window in use |
| `cache` | `cache:97%` | The share of the last request's input that the prompt cache served |
| `cache_age` | `cache_age:3m12s` | The time since the last request started |
| `model` | `Fable 5.2` | The model |
| `effort` | `high` | The effort of the last request |
| `session_time` | `session:2h10m` | The time since the session started |

`cache`, `cache_age` and `effort` describe the last request of the main conversation. They stay hidden until the first
request of a new conversation, and a resumed conversation takes them from the end of its transcript.

`context_tokens` follows each request of the main conversation. While the client has no count for the conversation,
before its first request and after `/clear`, the chip shows dashes in the comment color, such as `⌸ -/1M (-%)`.

The client compacts the conversation at a window that can be smaller than the model's, and the share counts against that
window. Its automatic compaction starts some way ahead of that window, so the client compacts before the share reaches
100%. A share above 100% shows as it is, as in `⌸ 412K/1M (103%)` for a compaction window of 400K. While the mod holds
no compaction window, the share counts against the model's window. The client can move the window inside a session, and
the chip follows the move with the next request.

`cache_age` counts from the start of the request, which is where the lifetime of the cache starts. Its number changes
color at two marks, which the README lists under [First line](../README.md#first-line).

The client gives a mod the model's id alone, so the chip shows a label made from the id: `claude-fable-5-2` reads
`Fable 5.2`, and `claude-haiku-4-5-20251001` reads `Haiku 4.5`. The mod shows an id of a different form as it is.

The default layout hides `session_time`. The chip counts from the start that the client gives for the session: its
launch, for a resumed session its first launch, and the moment of a `/clear`, which starts the count over.

The default layout gives the order of the drops: from a line that is too wide the mod drops `session_time`, then
`cache`, `cache_age` and `effort`. `context_tokens` and `model` stay.

### Line 2, the place

| Chip | Example | Shows |
| --- | --- | --- |
| `cwd` | `⌂ ~/projects/app` | The session's directory, in place of `branch` |
| `branch` | `⎇ app/feat/x` | The repository and the branch |
| `git_files` | `+2 -1 ~3` | The files added, removed and changed in the working tree |
| `git_stash` | `stash:1` | The number of stash entries |
| `git_sync` | `sync:+1/-2` | The commits ahead of the upstream branch and behind it |
| `git_state` | `rebase` | An operation in progress: `cherry-pick`, `conflict`, `merge`, `rebase` or `revert` |
| `git_worktree` | `gwt` | A linked worktree |
| `subfolder` | `⌂ hooks/` | The session's directory below the top of the working tree |
| `git_commit` | `a1b2c3d 2h10m` | The last commit, with its short hash and its age |
| `git_lines` | `Δ +120 -30` | The lines that the working tree adds and removes against the last commit |

The line starts with `branch` inside a git repository whose branch the mod can read, and with `cwd` anywhere else. The
repository's name comes from the `origin` remote, and from the repository's folder where there is no such remote. The
folder also gives the name where the mod can make no web address from the remote's address, as with an address in git's
remote helper form such as `hg::https://example.org/team/app`. A detached head reads `HEAD`.

The mod draws the name of a default branch in green and the name of each other branch in magenta. The README says under
[Default branch detection](../README.md#default-branch-detection) which branches count as default.

The `+` count of `git_files` includes the untracked files, and a new folder adds one for each file in it.

The default layout hides `subfolder`, `git_commit` and `git_lines`. `git_lines` counts the staged and the unstaged lines
of the tracked files against the last commit. It counts no line of an untracked file and no line of a binary file.
`git_commit` takes the age of the commit from the committer's time.

For `git_state` the mod looks for unmerged files before it looks for the marker file of an operation. A merge or a
rebase that stopped on a conflict therefore reads `conflict`, and so does a stash pop, which leaves no marker.

A session's directory can be deleted while the session runs. The mod then draws one chip on the line, in red: the
repository and the branch from the last read of that directory, or the path where it has no such read.

The default layout gives the order of the drops: from a line that is too wide the mod drops `subfolder`, then
`git_commit`, `git_lines`, `git_worktree`, `git_stash`, `git_sync`, `git_state` and `git_files`. `cwd` and `branch`
stay.

### Line 3, the usage limits

The mod draws the usage chips with the option `usage_line` on, on whichever line they stand. The default layout starts
their line with the glyph `⌁`.

| Chip | Example | Shows |
| --- | --- | --- |
| `usage_account` | `user@example.com` | The account's email, cut at 32 characters |
| `usage_plan` | `Max 20x` | The plan, and a factor such as `20x` where the name of its rate limit tier ends in one |
| `usage_session` | `5h:23% (2h10m)` | The share of the 5 hour window in use and the time to its reset |
| `usage_week` | `7d:61% (3d)` | The same for the 7 day window |
| `usage_fable` | `fable:40% (3d)` | The same for the weekly window of the Fable models |
| `usage_spend` | `spend:$12/$50 (24%) (11d)` | The month's extra usage, its limit and the time to the next month |
| `usage_error` | `usage:403` | A request that fails, with the status of its last try |

The figures come from three sources:

| Chips | Source |
| --- | --- |
| `usage_account`, `usage_plan` | The profile request |
| `usage_fable`, `usage_spend` | The usage request |
| `usage_session`, `usage_week` | The rate limit windows that the client reports, else the usage request |

"What the mod reads and sends" describes the two requests, which need the client's own subscription login. An answer of
the usage request says whether extra usage is on for the account, and the mod draws no `usage_spend` where it is off.

A fetched figure keeps its fill color while its fetch is no older than 120 seconds, or than two fetch intervals where
those are longer. After that the mod draws the figure in the comment color, because the present figure may differ by
then. The mod shows a window only up to its reset time, the client's own windows included. `usage_spend` counts as reset
at the start of the month after its fetch, in the local time zone.

The mod draws `usage_error` while one of the two requests fails and the mod holds no good answer of it. The chip shows
the request, `usage:` or `profile:`, and then the HTTP status of its last failed answer, so an answer of status 200 with
a body that the mod cannot use reads `usage:200` or `profile:200`. It reads `usage:failed` or `profile:failed` where the
client refused the request or no answer came. Where both requests fail in this way, the chip shows the usage request.
While the mod holds a good answer of a request, it draws no chip for it. The line then keeps what that answer gave
through the failures, and a fetched figure turns to the comment color once its fetch is too old. The default layout
leaves `usage_error` out of its order of drops, so the mod keeps the chip on a line that is too wide.

The default layout gives the order of the drops: from a line that is too wide the mod drops `usage_plan`, then
`usage_account`, `usage_spend`, `usage_fable`, `usage_week` and `usage_session`.

### The agent rows

| Chip | Example | Shows |
| --- | --- | --- |
| `name` | `Find callers` | The agent's name, else the description of its task |
| `type` | `Explore` | The agent's type |
| `branch` | `⎇ app/fix/login` | The repository and the branch of the agent's directory |
| `cwd` | `⌂ folder` | The folder of the agent's directory, outside a git repository |
| `status` | `running` | The agent's status as the client reports it: `running`, `idle` or `waiting` |
| `activity` | `Read files` | The agent's latest progress summary, else the description of its task |
| `context_tokens` | `10K/1M (1%)` | The tokens in the agent's context, the size of its window and the share in use |
| `elapsed` | `1m05s` | The time since the agent started |
| `model` | `claude-sonnet-5-5` | The model's id |
| `effort` | `medium` | The agent's effort, else the effort of its last request |
| `description` | `Check the parser` | The description of the agent's task |

Whether a row has a place chip, and which one, depends on the agent's directory:

| The agent's directory | Place chip |
| --- | --- |
| The session's directory | None |
| In the session's repository, on the session's branch | None |
| On a different branch, or in a different repository | `branch` |
| In no git repository | `cwd` |

`status` shows the agent's status as the client reports it: `running` while the agent runs a turn, `idle` between two
turns until a message wakes it, and `waiting` while the agent is held on its own background work, on a plan's approval
or, as a background subagent, on a call of `Agent`.

`activity` is the description of the agent's task until the client has a progress summary of the agent. The client
writes no summary while the variable `CLAUDE_CODE_DISABLE_AGENT_PROGRESS_SUMMARIES` is set. The mod hides `activity`
when it repeats the name, so the row of an agent with no name shows the description once.

The share of a row's `context_tokens` counts against the window of the agent's model, because the client gives no
compaction window of an agent.

The default layout hides `description`. The row of an agent with no name of its own has none, since the description is
its name. A row that shows `description` leaves `activity` out while the two read the same, so the row shows the
description and the progress summary side by side once the client has a summary.

The rows of subagents and the rows of teammates have a layout each. While a row is wider than the width that the client
gives for it, the mod follows the order of the drops of the row's layout: at the turn of `activity` it cuts the chip
short or takes it out, at the turn of each other chip it takes the chip out, and once the order is used up it cuts
`name` short. The steps below are those of the default layout, in order:

1. It takes out `description`, where a layout shows it.
2. It takes out `type`.
3. It cuts `activity` short and ends it with `…`, or takes it out when fewer than 6 of its cells would stay.
4. It takes out `branch` or `cwd`, then `elapsed`, `effort`, `model`, `context_tokens` and `status`.
5. It cuts `name` short and keeps 1 of its cells at least.

The mod draws the rows of subagents and teammates. Each row stays the client's own while `agent_rows` is off. Where the
client's settings already draw a row, the mod's row takes the place of that drawing.

## The layout

A layout decides where the chips of the band and of the agent rows stand. It holds five lines: the three lines of the
band from the top in `band.lines`, the row of a subagent in `rows.subagent` and the row of a teammate in
`rows.teammate`. Each line has four members:

| Member | Holds |
| --- | --- |
| `chips` | The chips of the line by name, in their order from left to right |
| `drop` | The order of the drops, from the chip that a line that is too wide takes out first. A chip of the line that `drop` does not name never drops |
| `glyph` | The glyph at the start of the line, or an empty text for none |
| `hidden` | The chips of the line that the mod does not draw |

The layout has two pools of chips: the chips of the band, which the tables of the three lines above list, and the chips
of the rows, which the table of the agent rows lists. A chip of the band stands on the line of the band whose `chips`
names it, so it can stand on any of the three lines. Each pool has a map of chip glyphs, `band.glyphs` and
`rows.glyphs`, which gives a chip its glyph by the chip's name. The rows of subagents and of teammates share theirs.

The plugin's store, a JSON file under the client's configuration directory, holds the layout under the key `layout`. One
layout thus holds for each session and each project of that directory. The command `/chips` opens the
[chip editor](../README.md#the-chip-editor), which changes the layout. The editor writes the key at each edit, its own
session draws the edit at once, and each other session draws it within 10 seconds. A `git_commit` or a `git_lines` that
an edit shows draws later, with the next read of the session's directory, within 10 seconds after the session draws the
edit. While the key holds no layout, the mod draws the default layout:

```json
{
  "band": {
    "glyphs": { "branch": "⎇", "context_tokens": "⌸", "cwd": "⌂", "git_lines": "Δ", "subfolder": "⌂" },
    "lines": [
      {
        "chips": ["context_tokens", "cache", "cache_age", "model", "effort", "session_time"],
        "drop": ["session_time", "cache", "cache_age", "effort"],
        "glyph": "",
        "hidden": ["session_time"]
      },
      {
        "chips": [
          "cwd", "branch", "git_files", "git_stash", "git_sync", "git_state", "git_worktree", "subfolder", "git_commit",
          "git_lines"
        ],
        "drop": [
          "subfolder", "git_commit", "git_lines", "git_worktree", "git_stash", "git_sync", "git_state", "git_files"
        ],
        "glyph": "",
        "hidden": ["subfolder", "git_commit", "git_lines"]
      },
      {
        "chips": [
          "usage_account", "usage_plan", "usage_session", "usage_week", "usage_fable", "usage_spend", "usage_error"
        ],
        "drop": ["usage_plan", "usage_account", "usage_spend", "usage_fable", "usage_week", "usage_session"],
        "glyph": "⌁",
        "hidden": []
      }
    ]
  },
  "rows": {
    "glyphs": { "branch": "⎇", "cwd": "⌂" },
    "subagent": {
      "chips": [
        "name", "type", "branch", "cwd", "status", "activity", "context_tokens", "elapsed", "model", "effort",
        "description"
      ],
      "drop": [
        "description", "type", "activity", "branch", "cwd", "elapsed", "effort", "model", "context_tokens", "status"
      ],
      "glyph": "",
      "hidden": ["description"]
    },
    "teammate": {
      "chips": [
        "name", "type", "branch", "cwd", "status", "activity", "context_tokens", "elapsed", "model", "effort",
        "description"
      ],
      "drop": [
        "description", "type", "activity", "branch", "cwd", "elapsed", "effort", "model", "context_tokens", "status"
      ],
      "glyph": "",
      "hidden": ["description"]
    }
  }
}
```

The mod reads a stored value with four rules:

**A value of another shape.** A value that has not the shape of the default layout reads as the default layout. The
shape is three lines in `band.lines`, a line in `rows.subagent` and in `rows.teammate`, a text as each value of
`band.glyphs` and of `rows.glyphs`, and in each line a list of texts in `chips`, `drop` and `hidden` and a text in
`glyph`. The mod fills in no missing member, so a value that lacks one draws the default layout whole.

**A chip that the layout does not name.** A chip of the band that no line of the band names stands at the end of its
line in the default layout, and a chip of the rows that a row does not name stands at the end of that row. Such a chip
is hidden and comes first in `drop`. It thus moves no chip that the layout names, and once it is shown, a line that is
too wide drops it before the others.

**The glyphs.** The mod takes the control characters, the direction marks and the line separators out of each glyph, as
it does for the text of a chip, and cuts the glyph to four cells. A chip that the map of its pool does not name takes
its glyph of the default layout, and an empty glyph in the map draws none.

**The name of a row.** The mod takes `name` out of `drop` of each row, because the name says which agent a row belongs
to. A row cuts its name short once its order of drops is used up, and keeps 1 cell of the name at least.

The mod puts one space between a glyph and what follows it, and an empty glyph draws nothing, its space included. The
glyph of a chip stands in front of the chip's text and is part of the chip: it moves, hides and drops with the chip, and
its cells count when the mod fits the line. On `branch`, on `cwd` and on `subfolder` the glyph takes the color and the
link of the chip's first part, and on each other chip the comment color. The glyph of a line stands in the comment color
in front of the first chip that the line keeps, whichever chips hide or drop, and the mod fits the line's chips to the
width less the cells of that glyph and its space. In a row the line glyph starts the body, behind the client's bullet. A
line or a row that keeps no chip draws no glyph either.

Where the mod cuts `activity` or `name` short, the glyph of the chip stays whole and the cut shortens the text behind
it. What is left takes the color of the first part of that text, and the floors of 6 cells and of 1 cell count that
text alone.

The mod reads the key at the start of a session, before the first usage round, and then each 10 seconds. A session thus
draws, within 10 seconds, a layout that another session or a person stored. Where the store refuses a read, the session
keeps the layout that it draws until a later read lands. Before its first read lands, a session draws the default
layout with `usage_account` hidden, so the account email stays off the screen from the start of a session whose stored
layout hides it.

## What the mod reads and sends

### With the default options

The mod sends nothing over the network. It registers the command `/chips`, and it writes the layout to the plugin's
store when a person edits it in the chip editor. It reads:

- The effort and the token usage of each request of the main conversation, and the name of each tool call
- The end of the session's transcript, 4 MiB at most, for the effort, the time and the token counts of the last request
- The environment variables `ANTHROPIC_BASE_URL`, `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`,
  `CLAUDE_CONFIG_DIR`, `FORCE_COLOR`, `FORCE_HYPERLINK`, `HOME`, `NO_COLOR`, `TERM_PROGRAM` and `USERPROFILE`
- The git state of the session's directory and of each agent's directory, through `git` and the files of the git
  directory
- The layout in the plugin's store, at the start of the session, each 10 seconds and at each edit in the chip editor,
  as "The layout" describes
- The session's facts that the client gives a mod: the agent list, the context figures, the directory, the model, the
  `origin` remote, the rate limit windows and the start of the session

The mod reads the context figures with the client's local estimate of the context breakdown, for which the client sends
no request.

Each `git` call runs with `GIT_OPTIONAL_LOCKS=0`, so a status read takes no lock on the index. The mod keeps what it
reads in the client's session state under the plugin's name, where other installed mods can read it. Of the `origin`
remote it keeps the repository's name and its web address there. The remote's own address can carry a user and a token,
so the mod leaves that address out of the state.

### With the usage line on

With `usage_line` on and `usage_fetch_interval_seconds` above zero, the mod runs a usage round at the start of the
session and then each 10 seconds.

**The login.** The mod asks the client for a handle to the session's credential. The client keeps the credential and
adds it to a request itself, and only for a first-party host such as `api.anthropic.com`. The mod holds the handle for
the length of the round.

**The config file.** On a subscription login the mod takes `oauthAccount.accountUuid` and
`oauthAccount.organizationUuid` from the client's config file, `.claude.json` in `CLAUDE_CONFIG_DIR` or else in the home
directory. The two ids stay in the mod's own memory and reach neither the session state nor a request, and nothing else
of the file's text leaves the function that reads it. In each round the mod asks for the file's size and change time. It
reads the file where it holds no read of it, where the size or the change time differs from that of its last read, or
where that read started less than 2 seconds after the file's change time. The last rule is for a file system with a
coarse clock, where a later write can carry the same change time. In each other round the mod takes the two ids of its
last read. It reads the file in parts of 4 MiB, the most that the client lets a mod read at once, and it reads no file
above 32 MiB. After the last part the mod asks for the size and the change time once more. Where one of the two changed
during the read, the text can hold parts of two versions, and the round ends there: the mod sends no request and changes
nothing, and in the next round, 10 seconds later, it reads the file again. Where a file of more than one part changed
less than 2 seconds before the read, the mod reads it a second time in the same round, and the round also ends where the
two texts differ.

The mod compares the kind of the session's credential (an API key, none or a subscription login), and on a subscription
login the two ids, with those of the round before. A file that the mod could read in the round before and cannot read
now counts as a difference, also where that file named no account. On a difference the mod takes the login for changed
and starts over: it drops the email, the plan and the figures it holds, and the round goes on like the first round of a
session. Where the login before was a subscription login, the mod also drops the two windows that the client measured
for it, so that line 3 shows the fetched windows of a new subscription login until the client reports its own again. The
mod drops the fetched figures and the two windows in the same way where the two ids did not change and a profile answer
names a different account, email or organization than the answer before it.

The mod also compares the two ids of the file with the account id and the organization id of the profile answer.
According to its code, Claude Code 2.1.328 writes the file's two ids from its own answer of the profile route, so with
that version the ids are equal for the login that the file names. While the config file names the two ids of the profile
answer, the mod asks the profile route once an hour, and the session shares its usage answer in the way that "The store"
describes. The mod sees a switch between two subscription logins only through the file and through the next profile
answer. Until one of the two shows the switch, a session that shares its answer writes the figures of the new login to
the record of the earlier one, and its line 3 can show those figures beside the email and the plan of the earlier login.
The file can show the switch late or not at all, and the next profile answer can be up to an hour away, or more while
that route fails. In the round that shows the switch, the session takes the figures out of the earlier login's record in
the store, so that the figures of the new login do not wait there for the next session of the earlier one. The record
keeps its backoff, the status of a failed request and the time of its next try. The session does this only while it
still holds the key of the earlier login, and in the usual case that round is the last one in which it holds the key.
The figures thus stay where the store refuses the read or the write, where the session ends or the mod reloads before
that round, and where a round with no subscription credential came first. A second session of the earlier login that
read those figures from the record before that round keeps them on its line until a good answer is in the record again.

While the mod cannot read the file at all, as with a file above 32 MiB, a file whose text is no JSON object or a missing
file, it cannot see a change of the login there. A switch between two subscription logins then shows only in the answer
of the profile route, so the mod asks that route once per fetch interval, and once an hour where the interval is longer
than that. Line 3 can therefore show one login's figures beside the email and the plan of a second one. The mod asks the
profile route again within the hour at the latest, and when a request fails it asks again after the waits named below.
The earlier email and plan stay until the next good answer of that route. An answer that names a different account,
email or organization replaces them. With that answer the mod also drops the fetched figures and the two windows that
the client measured, so line 3 shows the fetched windows of the new login until the client reports its own again. In
such a round the mod also keeps the usage answer in the session state alone, because in the store the figures of a
second login would land under the key of the first.

While the config file does not name the two ids of the profile answer, the mod asks the profile route once per fetch
interval, and once an hour where the interval is longer than that. As it does for a file that it cannot read, it keeps
the email and the plan of the last good profile answer on the line, and it keeps the usage answer in the session state
alone. Examples are a config file with no `oauthAccount`, a credential of a login other than the one in the config file
and a login change that the profile answer already shows while the config file still names the earlier login.

**The requests.** In a session that runs on the client's own subscription login, the mod sends up to two requests, each
a `GET` with the header `anthropic-beta: oauth-2025-04-20` and the handle:

- `https://api.anthropic.com/api/oauth/profile`, once an hour, after a change of the login and after a reload of the
  mod, for the email and the id of the account, the id and the rate limit tier of its organization, and the plan. While
  the config file does not name the two ids of the profile answer, or the mod cannot read the file, this request leaves
  once per fetch interval where that is shorter than an hour.
- `https://api.anthropic.com/api/oauth/usage`, once per fetch interval, for the spend and the windows

Neither route is part of a documented API, so the mod cannot rely on either one to stay as it is.

A request fails at once when the client refuses it or when it ends with no answer. It also fails when its answer has a
status other than 200 or a body that the mod cannot use, or when no answer comes within 30 seconds. The mod can use the
body of a usage answer only where it holds a reading, so an answer with status 200 and no reading is a failed one. A
reading is a window with its share in use, the share of the extra usage or its amount together with its limit, or the
word that extra usage is off. After each failure, a refusal included, the mod waits before it asks that route again: 2
minutes after the first failure in a row, then 4, then 8, and 10 minutes from the fourth on. Where the failed answer
carries a `Retry-After` header, its time replaces that wait, raised to 1 minute or cut to 1 hour.

The mod keeps the figures of the last good answer on the line through the failures. While a route fails and the mod
holds no good answer of it, line 3 ends with the chip `usage_error`, which "Line 3, the usage limits" describes. While
the mod has a good answer of neither route, line 3 shows the two windows that the client reports. Where the client
reports none, the line shows that chip alone after a failure, and it stays hidden before the first one.

**The session state.** With the usage line on, the mod's part of the client's session state holds the kind of the
credential, the plan, the present backoffs, the rate limit tier, the times of the fetches and of the next tries, and the
usage figures. While a route fails, the state also holds the status of that route's last failed request. It holds a
count as well, which the mod raises each time it starts over and with each good answer of the profile route. The mod
uses the count to tell which state its memory describes, and the count names no account. The state holds no email and no
id of an account or an organization. Each other installed mod can read the session state. A mod that hooks the client's
file reads still sees the text of the config file when this mod reads it, and a mod that hooks the rows of the band sees
the email that the band draws. The address of the `origin` remote can carry a user and a token, so of that remote the
state holds the repository's name and its web address alone.

The email that line 3 shows stays in the mod's memory, which a reload of the mod empties while the state stays. After a
reload the mod therefore starts over, and line 3 shows nothing that the mod fetched until the profile request that
follows has ended. At each start, a reload included, the mod also empties the two windows that the client measured and
asks the client for them anew, because after a reload it cannot name the login that the client measured them for. It
does so with the usage line off as well.

**The store.** The mod also keeps the answer of the usage route in the plugin's store, a JSON file under the client's
configuration directory. The key holds the account's id, or its email where the profile names no id, and the
organization's id. A profile that names no organization gives no key. The sessions of one account and organization share
the record, each one only while its config file names the two ids of its profile answer. A session writes the time of
its next try into the record before it asks, and a second session that reads the record after that write asks nothing
until that time. The store has no write that tests a value first, so two sessions that find the record due at the same
moment can both ask. The record holds the present backoff, the reset times and shares of the windows, the spend figures,
the time of the fetch and the time of the next try. While the usage route fails, the record also holds the status of
that route's last failed request. A session writes new figures to the record only from a good answer to the usage
request of the same round. Figures that it fetched earlier, while it shared no record, never reach the record. In two
rounds a session takes the figures out of a record that it shared: the round in which its config file names different
ids or none, or can no longer be read, and the round in which a good profile answer gives a different key or no key. A
request that fails reads the record again right before its write and writes the figures that it found there, so it puts
back none that left the record before that read. The answer stays in the session state alone while the config file does
not name the two ids of the profile answer, while the mod cannot read the file, and while the mod has no key for the
store: the profile names no organization, or the profile route has named no account yet.

### When no request leaves

- An API key pays for the session.
- `ANTHROPIC_BASE_URL` names an address other than `https://api.anthropic.com` or `https://api.claude.com`.
- `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is set.
- `CLAUDE_CODE_USE_BEDROCK` or `CLAUDE_CODE_USE_VERTEX` is on. As in the client, the values `1`, `on`, `true` and `yes`
  count as on, in any letter case.
- The client holds no first-party credential for the session, as with no login, through a gateway or on a third-party
  provider.
- The mod cannot read `ANTHROPIC_BASE_URL`, `CLAUDE_CODE_USE_BEDROCK` or `CLAUDE_CODE_USE_VERTEX`. A variable that the
  mod cannot read may still name a gateway, so such a session counts as one on a custom endpoint until its next start.
- `usage_fetch_interval_seconds` is zero.
- `usage_line` is off.

With `usage_line` off or the interval at zero the mod runs no usage round: it asks for no handle, reads neither the
config file nor the usage record in the store, and empties the usage figures in its state. A record in the store stays,
because a second session may still use it.

On Bedrock, on Vertex and at an `ANTHROPIC_BASE_URL` other than the two addresses above, a round ends before the mod
asks for the handle, and the mod empties the usage figures in its state. The same holds where the mod cannot read one of
the three variables that it reads the endpoint from. The state outlives a reload of the mod, and this step leaves no
plan and no fetched figure of an earlier login in it. With an API key or with no handle a round ends right after the mod
has asked for the handle. The mod then keeps the kind of the credential in its state and drops the email, the plan and
the figures of a subscription login that the session had before, together with the two windows that the client measured
for that login. In these cases the mod reads neither the config file nor the usage record in the store.

While `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is set, a round on a subscription login runs in full: the mod reads the
two ids from the config file and asks for its requests, and the client refuses each request that carries the handle. A
refusal is a failed request, so the mod asks again after the waits named above, and line 3 shows the chip `usage_error`.

## Limitations

**Agent rows.** The client asks for a row again each 5 seconds and on a change of the agent's status, so `elapsed` moves
in steps of 5 seconds. The mod reads the repository and the branch of an agent's directory through `git` alone. Without
`git`, or when its call fails or runs past `git_timeout_ms`, an agent in a directory other than the session's gets a
`cwd` chip inside a git repository too. White is the color of an agent's name, so the name cannot be read against a
light terminal background. The mod writes the colors of a row as 24-bit codes, on a terminal with no truecolor support
as well.

In a test, Claude Code 2.1.351 took the row of an idle teammate out of the list 32 to 44 seconds after the teammate went
idle, each time about half a minute after the team lead's last turn ended, so `idle` showed for that long. The client
can fold the rows of idle teammates into one line of its own, such as `1 idle agent`, and the mod draws no part of that
line. For a teammate that runs in a terminal pane of its own, the client gives no model, no context window and no last
request, so its row has no `context_tokens` and no `model`, and no `effort` where the teammate has no effort of its
own. The status of such a teammate is the word that it last wrote to the roster of its team, and a closed pane leaves
that word standing.

**Cache age.** After a resume, `cache_age` counts from the time that the transcript gives for the last answer. That time
is later than the start of the request, so the age reads too low, by the length of that answer at most. A resume after a
request that failed takes `cache`, `cache_age` and `effort` from the request before it.

**Chip editor.** The arrows of the chip editor select on the terminal alone, because the client raises the key events of
a pane there alone. In the desktop app, in VS Code and in the mobile app the editor's letter keys take a click or a tap,
and a click or a tap on a line or a chip of the picture selects it. A drag needs the terminal or the desktop app, the
two surfaces where the client draws a region of a mod that hears the pointer, and the terminal reports the mouse in
Claude Code's fullscreen layout alone. A drag marks its target and moves the chip or the line at the release, and the
picture keeps its order until then: the selection stays on the chip or the line that the drag carries, and the chip or
the heading that the release would act on draws underlined. The picture shows sample data, the examples of the chip
tables above, and no fact of the session. It shows each chip of the layout at once, so `cwd` stands beside `branch`,
where the status line draws one of the two, and `usage_error` beside the usage figures. A chip can thus leave a line of
the picture at a sample width where the status line keeps it.

**Fetched chips.** `usage_account`, `usage_fable`, `usage_plan` and `usage_spend` need the client's own subscription
login. A session has none of the four when an API key pays for it, on Bedrock and Vertex, while
`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is set, and on a custom endpoint. Line 3 then shows `usage_session` and
`usage_week` where the client reports those windows. On a subscription login with
`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` set it also shows `usage_error`, because the client refuses the mod's
requests. In each other case the line stays hidden where the client reports no window.

**Git.** `git_timeout_ms` is the time limit of one `git` process, and a read of the session's directory starts four of
them side by side. It starts one more for `git_commit` and one for `git_lines` while a layout shows the chip, and a chip
that a layout starts to show gets its fact with the next read, within 10 seconds. The chips of a process that runs past
the limit stay off the line until a read gets its answer in time, and the next read starts within 10 seconds. The mod
also asks for a read when a turn ends and after a call of `Bash`, `Edit`, `NotebookEdit` or `Write`. Such reads start at
least 2 seconds apart. For the tool calls and turn ends that fall inside the 2 seconds, the mod asks for one more read
when the 2 seconds are over. A read can wait behind one under way and takes the time of its `git` calls, so the counts
can follow a change later than that. For a turn end or a tool call of an agent the mod asks for a read only where the
agent's directory is the session's directory. A change that an agent in a different directory makes in the session's
directory shows with a later read, and the next read of the timer starts within 10 seconds. Without `git` on the path
the line still shows the repository and the branch, which the mod then reads from the files of the git directory.

**Links.** With the option `links` on, `branch` is a link to the repository's web page, `https://<host>/<owner>/<name>`
from the `origin` remote, on a terminal that draws hyperlinks. The mod looks at `FORCE_HYPERLINK` first: with `0` or
`false` it draws plain text, and with any other value a link. Without that variable it draws a link where `TERM_PROGRAM`
is `ghostty`, `iTerm.app` or `vscode`. On any other terminal, tmux included, the client would write the address out
after the text, so the mod draws plain text there.
