# claude-statusline-mod

A mod for Claude Code that draws a status line in the band above the prompt and one row for each running agent in the
agent list. The status line shows how full the context is, how much of the last request the prompt cache served, how old
that cache is, the model, the effort and the state of the git repository. The option `usage_line` adds a third line with
the usage limits of the subscription.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/band-dark.svg">
  <img src="assets/band-light.svg" alt="The three lines of the status line with sample data">
</picture>

The picture shows the three lines with sample data. The mod hides a chip that has no data and draws no line that has no
chip, so a clean checkout of a default branch has a second line of one chip.

While agents run, the mod writes the row of each one in the agent list: the agent's name, its branch where that differs
from the session's, what it does at the moment, its context, its run time, its model and its effort.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/agent-row-dark.svg">
  <img src="assets/agent-row-light.svg" alt="The row of a running agent with sample data">
</picture>

## Requirements

- Claude Code 2.1.326 or later
- `git` on the path, for the git chips

The client loads the mod's TypeScript files as they are, so the install builds nothing.

## Install

In a session:

```text
/plugin marketplace add flobernd/claude-statusline-mod
/plugin install statusline-mod@claude-statusline-mod
```

The first line adds this repository as a marketplace, and the second installs the plugin `statusline-mod` from it. The
same two steps from a shell, here with the usage line switched on at the install:

```sh
claude plugin marketplace add flobernd/claude-statusline-mod
claude plugin install statusline-mod@claude-statusline-mod --config usage_line=true
```

## Options

The options are the plugin's settings in the client. Change them in `/plugin` or in `/config`, or pass
`--config key=value` to `claude plugin install`, once for each option.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `agent_rows` | boolean | `true` | Draw a status row for each running agent in the agent list. |
| `git_timeout_ms` | number | `500` | Milliseconds that one git call may take. A value of zero or less reads as 500. |
| `hidden_agent_chips` | string | empty | Chip names of the agent rows to hide, separated by commas. |
| `hidden_chips` | string | empty | Chip names of the status line to hide, separated by commas. |
| `links` | boolean | `true` | Make the branch chip a link to the repository's web page. |
| `usage_fetch_interval_seconds` | number | `60` | Seconds between two fetches of the usage limits. Zero stops the fetches. |
| `usage_line` | boolean | `false` | Draw a third line with the usage limits of the subscription. |

`hidden_chips` and `hidden_agent_chips` take the chip names of the tables below. The mod ignores a name that is no chip,
and the spaces around a name. It removes a hidden chip before it fits the line to its width.

The mod works on a timer of 10 seconds, so a `usage_fetch_interval_seconds` below 10 gives one fetch each 10 seconds.

## Chips

A `│` in the comment color, with a space on each side, separates the chips of a line. Each table lists its chips from
left to right. The mod fits each line to the width that the client reports for it, counted in terminal cells, and it
drops chips from a line that is too wide in the order named under the line's table.

### Line 1, the session

| Chip | Example | Shows |
| --- | --- | --- |
| `context_tokens` | `⌸ 412K/1M (41%)` | The tokens in the context, the size of the window and the share in use |
| `cache` | `cache:97%` | The share of the last request's input that the prompt cache served |
| `cache_age` | `cache_age:3m12s` | The time since the last request started |
| `model` | `Fable 5.2` | The model |
| `effort` | `high` | The effort of the last request |

`cache`, `cache_age` and `effort` describe the last request of the main conversation. They stay hidden until the first
request of a new conversation, and a resumed conversation takes them from the end of its transcript.

`cache_age` counts from the start of the request, which is where the lifetime of the cache starts. The age turns amber
shortly before the cache expires and red once the cache has expired: at 4 and 5 minutes for a lifetime of 5 minutes, at
50 minutes and 1 hour for a lifetime of 1 hour. The lifetime is the one that the last cache write asked for. Where the
mod knows none, the marks are 5 minutes and 1 hour.

The client gives a mod the model's id alone, so the chip shows a label made from the id: `claude-fable-5-2` reads
`Fable 5.2`, and `claude-haiku-4-5-20251001` reads `Haiku 4.5`. The mod shows an id of a different form as it is.

From a line that is too wide the mod drops `cache`, then `cache_age`, then `effort`. `context_tokens` and `model` stay.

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

The line starts with `branch` inside a git repository whose branch the mod can read, and with `cwd` anywhere else. The
repository's name comes from the `origin` remote, and from the repository's folder where there is no such remote. The
branch is green on a default branch and magenta on any other. A default branch is one that the head of a remote points
to (`refs/remotes/<remote>/HEAD`). In a repository with no such head, `main` and `master` are the default branches. A
detached head reads `HEAD`.

`git_files` counts each untracked file as added. `conflict` shows while the index holds unmerged paths, whichever
operation left them.

When the session's directory no longer exists, the line shows the repository and the branch of the last read in red, or
the path in red when there was no earlier read of that directory.

From a line that is too wide the mod drops `git_worktree`, then `git_stash`, `git_sync`, `git_state` and `git_files`.
`cwd` and `branch` stay.

### Line 3, the usage limits

The mod draws this line with the option `usage_line` on. The line starts with the glyph `⌁`.

| Chip | Example | Shows |
| --- | --- | --- |
| `usage_account` | `user@example.com` | The account's email, cut at 32 characters |
| `usage_plan` | `Max 20x` | The plan, with the multiplier of its rate limit tier |
| `usage_session` | `5h:23% (2h10m)` | The share of the 5 hour window in use and the time to its reset |
| `usage_week` | `7d:61% (3d)` | The same for the 7 day window |
| `usage_fable` | `fable:40% (3d)` | The same for the weekly window of the Fable models |
| `usage_spend` | `spend:$12/$50 (24%) (11d)` | The month's extra usage, its limit and the time to the next month |

`usage_session` and `usage_week` show the client's own figures where the client reports them, and the fetched figures
where it reports none. The other four chips come from the two requests described under "What the mod reads and sends",
and they need the client's own subscription login. The mod hides `usage_spend` for an account whose extra usage is
switched off.

The mod draws a fetched figure in the comment color once it is older than two fetch intervals and older than 120
seconds. It removes a window whose reset time has passed, and the spend when its month ends.

From a line that is too wide the mod drops `usage_plan`, then `usage_account`, `usage_spend`, `usage_fable`,
`usage_week` and `usage_session`.

### The agent rows

| Chip | Example | Shows |
| --- | --- | --- |
| `name` | `Explore` | The agent's name, else its type, else its description |
| `branch` | `⎇ app/fix/login` | The repository and the branch of the agent's directory |
| `cwd` | `⌂ folder` | The folder of the agent's directory, outside a git repository |
| `activity` | `List and read files` | The agent's latest progress summary |
| `context_tokens` | `10K/1M (1%)` | The tokens in the agent's context, the size of its window and the share in use |
| `elapsed` | `1m05s` | The time since the agent started |
| `model` | `claude-sonnet-5-5` | The model's id |
| `effort` | `medium` | The agent's effort, else the effort of its last request |

A row has a `branch` or a `cwd` chip only when the agent works in a different directory than the session: `branch` when
that directory is on a different branch or in a different repository, `cwd` when it is in no git repository. The mod
hides `activity` when it repeats the name.

In a row that is too wide the mod first cuts `activity` short with `…`, and removes it when fewer than 6 cells of it
would stay. Then it drops `effort`, `model`, `context_tokens` and `elapsed`, in that order. `name` and the place chip
stay, and the mod cuts them short once the other chips are gone.

The mod draws the rows of subagents. The row of a teammate stays the client's own, and so does each row while
`agent_rows` is off.

## Colors

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/palette-dark.svg">
  <img src="assets/palette-light.svg" alt="The colors of the status line with their hex values">
</picture>

| Color | Hex | Marks |
| --- | --- | --- |
| amber | `#e0af68` | A cache close to its expiry, changed files, a git operation, a linked worktree, stashes |
| blue | `#7aa2f7` | Token counts |
| comment | `#565f89` | `activity`, countdowns, effort below `high`, `elapsed`, `git_sync`, labels, stale figures |
| cyan | `#7dcfff` | The directory and the repository's name |
| green | `#9ece6a` | Added files, the cache share, a default branch |
| magenta | `#bb9af7` | The account, a branch that is no default branch, effort from `high` up, the model, the plan |
| red | `#f7768e` | A conflict, an expired cache, a removed directory, removed files |
| white | `#ffffff` | The name of an agent |

A percentage of a budget, which is the context, the spend or a usage window, is green at 60 or less, amber below 85 and
red from 85. `effort` and `git_state` are bold.

The band hands each color to the client as a hex value. The client sends 24-bit color to a truecolor terminal and the
nearest of 256 colors to any other, and it sends no color while `NO_COLOR` is set. The agent rows carry 24-bit codes
that the mod writes itself. A `NO_COLOR` that is set and not empty removes them, unless `FORCE_COLOR` is set and not
empty.

## What the mod reads and sends

### With the default options

The mod sends nothing over the network. It reads:

- The effort and the token usage of each request of the main conversation, and the name of each tool call
- The end of the session's transcript, 4 MiB at most, for the effort, the time and the token counts of the last request
- The environment variables `ANTHROPIC_BASE_URL`, `CLAUDE_CODE_USE_BEDROCK`, `CLAUDE_CODE_USE_VERTEX`,
  `CLAUDE_CONFIG_DIR`, `FORCE_COLOR`, `FORCE_HYPERLINK`, `HOME`, `NO_COLOR`, `TERM_PROGRAM` and `USERPROFILE`
- The git state of the session's directory and of each agent's directory, through `git` and the files of the git
  directory
- The session's facts that the client gives a mod: the agent list, the context figures, the directory, the model, the
  `origin` remote and the rate limit windows

Each `git` call runs with `GIT_OPTIONAL_LOCKS=0`, so a status read takes no lock on the index. The mod keeps what it
reads in the client's session state under the plugin's name, where other installed mods can read it.

### With the usage line on

With `usage_line` on and `usage_fetch_interval_seconds` above zero, the mod runs a usage round at the start of the
session and then each 10 seconds.

**The login.** The mod asks the client for a handle to the session's credential. The client keeps the credential and
adds it to a request itself, and only for a first-party host such as `api.anthropic.com`. The mod holds the handle for
the length of the round.

**The config file.** The mod reads the client's config file, `.claude.json` in `CLAUDE_CONFIG_DIR` or else in the home
directory, and takes `oauthAccount.accountUuid` and `oauthAccount.organizationUuid` out of it. The mod takes a change of
the two ids as a change of the login. It then drops the figures it holds and asks for them again. The ids stay in the
session state and go into no request, and nothing else of the file leaves the function that reads it.

**The requests.** In a session that runs on the client's own subscription login, the mod sends up to two requests, each
a `GET` with the header `anthropic-beta: oauth-2025-04-20` and the handle:

- `https://api.anthropic.com/api/oauth/profile`, once an hour and after a change of the login, for the email, the ids of
  the account and its organization, and the plan
- `https://api.anthropic.com/api/oauth/usage`, once per fetch interval, for the spend and the windows

The mod sends a failed request again when its `Retry-After` header says so, held between one minute and one hour, and
otherwise after a wait that doubles from two to ten minutes. A request with no answer after 30 seconds counts as failed.
The figures of the last good answer stay on the line in the meantime.

**The store.** The mod keeps the answer of the usage route in the plugin's store, a JSON file under the client's
configuration directory. The key holds the account's id, or its email where the profile names no id, and the
organization's id where the profile names one. The sessions of one account and organization share the record, so they
ask the usage route once per interval between them. The record holds the present backoff, the reset times and shares of
the windows, the spend figures, the time of the fetch and the time of the next try.

### When no request leaves

- An API key pays for the session.
- `ANTHROPIC_BASE_URL` names an address other than `https://api.anthropic.com` or `https://api.claude.com`.
- `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is set. The client then refuses a request that carries the handle.
- `CLAUDE_CODE_USE_BEDROCK` or `CLAUDE_CODE_USE_VERTEX` is on.
- The session has no login.
- `usage_fetch_interval_seconds` is zero.
- `usage_line` is off.

With `usage_line` off or the interval at zero the mod runs no usage round: it reads neither the config file nor the
store, and it empties the usage figures in its state. A record in the store stays, because a second session may still
use it. In each other case of the list the mod still reads the two ids from the config file.

## Limits

**Agent rows.** The client asks for a row again each 5 seconds and on a change of the agent's status, so `elapsed` moves
in steps of 5 seconds.

**Fetched chips.** `usage_account`, `usage_plan`, `usage_fable` and `usage_spend` need the client's own subscription
login. They stay absent in a session that an API key pays for, on Bedrock and Vertex, while
`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is set, and on a custom endpoint. Line 3 then shows `usage_session` and
`usage_week` where the client reports those windows, and stays hidden where it reports none.

**Git.** Each `git` call may take `git_timeout_ms`. A call that runs out of time leaves its chips off the line until the
next read, which follows within 10 seconds. Without `git` on the path the line still shows the repository and the
branch, which the mod then reads from the files of the git directory.

**Links.** With the option `links` on, `branch` is a link to the repository's web page, `https://<host>/<owner>/<name>`
from the `origin` remote, on a terminal that draws hyperlinks. The mod looks at `FORCE_HYPERLINK` first: with `0` or
`false` it draws plain text, and with any other value a link. Without that variable it draws a link where `TERM_PROGRAM`
is `ghostty`, `iTerm.app` or `vscode`. On any other terminal, tmux included, the client would write the address out
after the text, so the mod draws plain text there.

## License

MIT, see [LICENSE](LICENSE).
