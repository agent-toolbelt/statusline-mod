<!-- markdownlint-disable-file MD033 MD041 -->
<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <img src="assets/logo-light.svg" alt="claude-statusline-mod" width="440">
  </picture>
</div>

A status line mod for the [Claude Code](https://code.claude.com) CLI. The first line shows the context usage, the share
and the age of the prompt cache, the model and the effort level. The second shows the working directory or the git
repository with its status, and an optional third shows the usage limits of the subscription. The mod also fills the row
of each subagent and each teammate in the agent list.

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/band-dark.svg">
    <img src="assets/band-light.svg" alt="The three lines of the status line with sample data">
  </picture>
</div>

## Features

- Two lines in the band above the prompt: context tokens with their share of the window at which Claude Code compacts
  the conversation, prompt-cache share, cache age, model and effort level on top, and below them the working directory,
  or the git branch with its repository name, working tree file counts, stash, sync, operation state and a mark for a
  linked worktree
- Four more chips that wait hidden in the default layout: the session's time, the subfolder, the last commit and the
  changed lines
- A fixed 24-bit palette that does not depend on the terminal's own colors, with `NO_COLOR` respected
- Chips that stay hidden while the mod has no data for them, so a clean repository gives a short line and a merge
  conflict or an expired prompt cache stands out. The context chip keeps its place with dashes until the first count
- A cache age that changes color against the cache lifetime of the main conversation's requests, so the chip warns as
  the real expiry comes near
- A clickable branch chip that opens the repository's web page (on by default, in Ghostty, iTerm2 and the VS Code
  terminal)
- Lines that fit the width that Claude Code gives the band and drop their least important chips first
- Agent rows (on by default): one row per subagent and per teammate in the agent list, with its name, type, status,
  latest activity, context usage, elapsed time, model and effort level. A chip with the description of the agent's task
  waits hidden in the default layout
- Optional usage limits line (off by default): the account email, the plan, the 5 hour and 7 day windows with reset
  countdowns, the weekly window of the Fable models and the extra-usage spend meter
- A chip editor, `/chips`, that changes the order of the chips, the hidden chips, the glyphs and the order of the drops
  of each line and each agent row with keys, on a picture of the lines with sample data
- No build step: Claude Code loads the mod's TypeScript files as they are
- No network use with the default options

## Requirements

- Claude Code 2.1.346 or later
- `git` on the path for the file, stash, sync and conflict chips, for `git_commit`, `git_lines` and `subfolder`, and
  for the `branch` chip of an agent row (without it, the second line still shows the repository, the branch, a linked
  worktree and an operation in progress)

## Installation

In a session:

```text
/plugin marketplace add flobernd/claude-statusline-mod
/plugin install statusline-mod@claude-statusline-mod
```

The first line adds this repository as a marketplace, and the second installs the plugin `statusline-mod` from it. The
same two steps from a shell, here with the branch link switched off at the install:

```sh
claude plugin marketplace add flobernd/claude-statusline-mod
claude plugin install statusline-mod@claude-statusline-mod --config links=false
```

The install builds nothing, because Claude Code loads the mod's TypeScript files as they are.

The mod also draws the row of each subagent and each teammate in the agent list:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/agent-row-dark.svg">
  <img src="assets/agent-row-light.svg" alt="The row of a running agent with sample data">
</picture>

A row starts with the agent's name, or with the description of its task for an agent with no name, and the agent's type
follows. A place chip after the type shows where an agent works when that differs from the session: the repository and
the branch for an agent on a different branch or in a different repository, and the folder name outside a git
repository. The agent's status, such as `running` or `idle`, follows the type and the place chip. The mod fits a row to
the width that Claude Code gives it: it first takes out the type, then cuts the activity text short and takes it out,
before it drops the place chip, `elapsed`, `effort`, `model`, `context_tokens` and `status`. The option `agent_rows`
switches the mod's rows off.

## Usage limits line

An opt-in third line shows the subscription limits that Claude Code otherwise keeps behind `/usage`: the account email,
the plan, the 5 hour and 7 day windows with reset countdowns, the weekly window of the Fable models and the extra-usage
spend meter. An account whose extra usage is off shows no spend meter. Set the option `usage_line` to draw the line.

The fetched chips need Claude Code's own subscription login. A session has none of them when an API key pays for it, on
Bedrock and Vertex, while `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is set and on a custom `ANTHROPIC_BASE_URL`. The
line then still shows the 5 hour and 7 day windows where Claude Code reports them.

The mod sends two requests for the line. `https://api.anthropic.com/api/oauth/usage` gives the Fable window and the
spend, once per `usage_fetch_interval_seconds` (default 60, `0` stops the fetches).
`https://api.anthropic.com/api/oauth/profile` gives the account email and the plan with its rate limit factor
(`Max 20x`), once an hour, and more often while the mod cannot match the login to Claude Code's config file. Neither
route is part of a documented API, so either one can change without notice. The 5 hour and 7 day windows are the rate
limit windows that Claude Code reports, and the usage answer fills in for them where Claude Code reports none.

The mod does not see the credential of the login. It asks Claude Code for a handle, and Claude Code adds the credential
to a request itself, only for a first-party host such as `api.anthropic.com`. To see a switch of the login, the mod
reads the account id and the organization id from Claude Code's config file, `.claude.json`. The two ids stay in the
mod's own memory and reach no request.

The sessions of one account and organization can share the usage answer through the plugin's store, a JSON file under
Claude Code's configuration directory. A session writes the time of its next try there before it asks, and a second
session that reads the record after that write asks nothing until that time.

A request that fails is tried again after the time of its `Retry-After` header, kept between 1 minute and 1 hour, or
else after a backoff of 2, 4 and 8 minutes and then of 10 minutes. The line keeps the figures of the last good answer
through the failures. While a route fails and the mod holds no good answer of it, the line ends with a `usage_error`
chip such as `usage:403`.

A fetched figure keeps its fill color while its fetch is no older than 120 seconds, or than two fetch intervals where
those are longer. After that the mod draws the figure in the comment color. A window leaves the line at its reset time,
and the spend at the start of the next month.

The account chip puts your email on screen. With `usage_account` selected, `h` in the [chip editor](#the-chip-editor)
hides it.

The [reference](docs/reference.md#what-the-mod-reads-and-sends) holds the full rules: what the mod reads, sends and
stores with the line on, how it follows a switch of the login, and when no request leaves.

## Configuration

The options are the plugin's settings in Claude Code. Change them in `/config` or in `/plugin`, or pass
`--config key=value` to `claude plugin install`, once for each option.

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `agent_rows` | boolean | `true` | Draw a status row for each running agent in the agent list. |
| `git_timeout_ms` | number | `500` | Milliseconds that one git call may take. A value of zero or less reads as 500. |
| `links` | boolean | `true` | Make the branch chip a link to the repository's web page. |
| `usage_fetch_interval_seconds` | number | `60` | Seconds between two fetches of the usage limits. Zero stops them. |
| `usage_line` | boolean | `false` | Draw a third line with the usage limits of the subscription. |

A layout decides, for each line of the status line and for the rows of subagents and of teammates, the order of the
chips, the hidden chips, the glyphs and the order in which a line that is too wide drops its chips. The
[chip editor](#the-chip-editor) changes the layout, and until a person edits it the mod draws its default layout. This
page describes the default layout. The reference prints it under [The layout](docs/reference.md#the-layout) with the
rules of a layout, and under [Chips](docs/reference.md#chips) it has an example of each chip and says what it shows.

The mod works on a timer of 10 seconds, so a `usage_fetch_interval_seconds` below 10 gives one fetch each 10 seconds.

`git_timeout_ms` is the time limit of one `git` process, so a repository that hangs cannot hold a line back. The chips
of a process that runs past the limit stay off the line until a later read gets its answer in time. Raise the value for
a machine or a repository where `git` is slow.

## The chip editor

The command `/chips` opens the chip editor, a pane that changes the [layout](docs/reference.md#the-layout) with keys,
also while a turn runs. The pane shows the five lines of the layout as a picture with sample data: the three lines of
the status line from the top, then the row of a subagent and the row of a teammate. A heading names each line, and each
chip of the layout shows its sample, also a chip whose fact the session does not have at the moment. The picture draws
three kinds of chip dim: a hidden chip, which is also struck out, a usage chip while the option `usage_line` is off, and
a chip that has left its line at the sample width.

The selected line or chip draws as a colored bar. Under the picture a line names it in words, with the order of the
drops of its line and the chips of that line that stay, and the next line gives the sample width, 160 cells at the
start.

| Key | Does |
| --- | --- |
| `Left`, `Right` | Selects the line or the chip before or behind, in the order of the picture |
| `Up`, `Down` | Selects the line above or below |
| `Shift+Left`, `k` | Moves the selected chip one place earlier, from the start of a line of the status line to the end of the line above, or moves the selected line of the status line up |
| `Shift+Right`, `j` | Moves the selected chip one place later, from the end of a line of the status line to the start of the line below, or moves the selected line of the status line down |
| `Shift+Up`, `Shift+Down` | Moves the selected chip to the end of the line of the status line above or below, or moves the selected line of the status line up or down |
| `h` | Hides the selected chip, or shows it again |
| `e`, `l` | Moves the selected chip earlier or later in the order of the drops of its line, so that it drops sooner or later |
| `p` | Pins the selected chip, so that it never drops, or takes the pin off, so that it drops last |
| `g` | Opens a text field for the glyph of the selected chip or line. Enter sets the glyph, 4 cells at most, and an emptied field sets no glyph |
| `n`, `w` | Steps the sample width down or up by 20 cells, between 40 and 160 |
| `Esc` | Closes the text field while it is open, else the pane |

A chip of the status line moves across its three lines, and a chip of an agent row stays on its row. On a new line a
chip keeps its hidden state and its pin, and a chip that can drop leaves first there. The rows of subagents and of
teammates share the glyphs of their chips. A key that changes nothing for the selection draws dim.

The editor writes each edit to the plugin's store, a JSON file under Claude Code's configuration directory, so one
layout holds for each session and each project of that directory. The status line and the agent rows draw each edit at
once, and each other session draws it within 10 seconds. A `git_commit` or a `git_lines` that an edit shows draws later,
with the next read of the session's directory, within 10 seconds after the session draws the edit.

On the terminal and in the desktop app, a click on a line or on a chip selects it, and a drag moves a chip in front of
the chip that it is released on, or to the end of the line whose heading it is released on. A drag of the heading of a
line of the status line moves that line to the place of the line that it is released on. The terminal reports the mouse
in Claude Code's fullscreen layout, which `/tui fullscreen` switches on, so outside that layout the keys alone edit. In
VS Code and in the mobile app each line and each chip is a button that selects it, and its label names in words what the
bar and the dim look show on the terminal: selected, hidden, switched off by `usage_line` or gone at the sample width.

The arrows select on the terminal alone, and the pane follows the selection of the arrows, so the line that an arrow
selects stays in view on a narrow terminal. In the desktop app, in VS Code and in the mobile app the letter keys of the
pane take a click or a tap. While the pane does not hold the keyboard, its keys draw dim, and `/chips` gives them back.
On the terminal a click on a line, a chip or a key of the pane gives them back too, except while the prompt holds text.

## Colors

The mod draws each chip from one fixed 24-bit palette, so a color means the same thing wherever it appears. Labels,
separators and values that need no attention stay in the muted comment tone. A chip takes a saturated color only where
its value carries information. A glyph takes the comment color, apart from the glyph of `branch`, of `cwd` and of
`subfolder`, which takes the color of the chip's first part.

| Name | Hex | Role |
| --- | --- | --- |
| Amber | <picture><source media="(prefers-color-scheme: dark)" srcset="assets/swatch-amber-dark.svg"><img src="assets/swatch-amber-light.svg" alt="#e0af68"></picture> | Worth a look: a cache age past its first mark, changed files, stashes, a git operation, a linked worktree |
| Blue | <picture><source media="(prefers-color-scheme: dark)" srcset="assets/swatch-blue-dark.svg"><img src="assets/swatch-blue-light.svg" alt="#7aa2f7"></picture> | Token counts |
| Comment | <picture><source media="(prefers-color-scheme: dark)" srcset="assets/swatch-comment-dark.svg"><img src="assets/swatch-comment-light.svg" alt="#565f89"></picture> | Labels, separators, stale figures, `usage_error` and values that need no attention |
| Cyan | <picture><source media="(prefers-color-scheme: dark)" srcset="assets/swatch-cyan-dark.svg"><img src="assets/swatch-cyan-light.svg" alt="#7dcfff"></picture> | Places: the directory and the repository |
| Green | <picture><source media="(prefers-color-scheme: dark)" srcset="assets/swatch-green-dark.svg"><img src="assets/swatch-green-light.svg" alt="#9ece6a"></picture> | Added, default or healthy |
| Magenta | <picture><source media="(prefers-color-scheme: dark)" srcset="assets/swatch-magenta-dark.svg"><img src="assets/swatch-magenta-light.svg" alt="#bb9af7"></picture> | Identity, and a step off the default: the account, the model, the plan, a branch that is no default branch, an effort of `high` or above |
| Red | <picture><source media="(prefers-color-scheme: dark)" srcset="assets/swatch-red-dark.svg"><img src="assets/swatch-red-light.svg" alt="#f7768e"></picture> | Needs attention, or removed |
| White | <picture><source media="(prefers-color-scheme: dark)" srcset="assets/swatch-white-dark.svg"><img src="assets/swatch-white-light.svg" alt="#ffffff"></picture> | The name of an agent |

Each figure that is a share of a budget takes one fill scale, so the context, the usage windows and the spend read
alike: green up to 60%, amber above 60% and below 85%, red from 85% up.

The tables below list the chips of each line from left to right.

### First line

| Chip | Coloring |
| --- | --- |
| `context_tokens` | Token counts blue, the glyph `⌸`, the punctuation and the dashes of a missing count comment, the share on the fill scale |
| `cache` | Label comment, share green |
| `cache_age` | Label comment. The age is comment, then amber and then red, at the marks of the main conversation's cache lifetime (below) |
| `model` | Magenta |
| `effort` | Bold magenta at `high`, `xhigh` and `max`, bold comment at `low` and `medium`, hidden for any other value |
| `session_time` | Label and time comment |

The marks of `cache_age` follow the lifetime of the prompt cache that the main conversation's requests use. The token
usage of a request counts the tokens that the request wrote to the cache at each of the two lifetimes, and the mod takes
the lifetime from the newest request that wrote some. A request that wrote at both lifetimes takes the lifetime of 1
hour. Until the mod has such a request, the chip keeps the wider marks.

| Cache lifetime | Comment | Amber | Red |
| --- | --- | --- | --- |
| 5 minutes | below 4m | 4m to below 5m | 5m and above |
| 1 hour | below 50m | 50m to below 1h | 1h and above |
| Not known yet | below 5m | 5m to below 1h | 1h and above |

The age counts from the start of the main conversation's last request, which is where the lifetime of the cache starts.
A start that lies ahead of the clock hides the chip.

### Second line

| Chip | Coloring |
| --- | --- |
| `cwd` | Cyan, on a line that has no `branch` chip. Red when the directory itself is gone |
| `branch` | Repository name cyan, the branch green on a default branch and magenta on any other. All red when the session's directory is gone, with the repository and the branch of the mod's last read |
| `git_files` | `+added` green, `-removed` red, `~changed` amber. Each untracked file counts as added |
| `git_stash` | Amber |
| `git_sync` | Comment, because the counts ahead and behind call for no action |
| `git_state` | Bold red for `conflict`, bold amber for `cherry-pick`, `merge`, `rebase` and `revert` |
| `git_worktree` | Amber |
| `subfolder` | Cyan, the glyph `⌂` included |
| `git_commit` | Comment |
| `git_lines` | `+added` green, `-removed` red, the glyph `Δ` comment |

### Third line

The window chips and the spend chip pair a comment label with a value on the fill scale, so the line reads as a row of
meters: the further into a budget, the warmer the number. The account and the plan are plain magenta text.

| Chip | Coloring |
| --- | --- |
| `usage_account` | Magenta |
| `usage_plan` | Magenta |
| `usage_session` | Label `5h:` comment, share on the fill scale |
| `usage_week` | Label `7d:` comment, share on the fill scale |
| `usage_fable` | Label `fable:` comment, share on the fill scale |
| `usage_spend` | Label `spend:` and the punctuation comment, both dollar amounts and the share on the fill scale |
| `usage_error` | Comment |

The reset countdowns are comment, and so is the glyph `⌁` that starts the line. A fetched figure whose fetch is too old
turns to the comment color, while the windows that Claude Code reports stay on the fill scale. The account and the plan
keep their magenta.

### Agent rows

The `name` is white, and `type`, `status`, `activity`, `elapsed` and `description` are comment. `branch`, `cwd`,
`context_tokens`, `model` and `effort` follow the rules above. In a row, `context_tokens` has no glyph and `model` shows
the model's id.

### Default branch detection

The branch is green on a default branch and magenta on any other, so one look tells a trunk from your own work.

The mod reads the default branch from the head that each remote of the repository publishes,
`refs/remotes/<remote>/HEAD`, which `git clone` records and `git remote set-head` refreshes. A trunk named `develop` or
`trunk` therefore counts as default, and so does the trunk of a remote that is not named `origin`. Each remote counts,
so in a fork whose `upstream` still uses `master` while `origin` moved to `main`, both branches read as default.

`main` and `master` count as default only where no remote has such a head.

### Terminals and themes

The band hands each color to Claude Code as a hex value. Claude Code sends 24-bit color to a truecolor terminal and the
nearest of 256 colors to any other, and it sends no color while `NO_COLOR` is set. The agent rows carry 24-bit codes
that the mod writes itself. A `NO_COLOR` that is set and not empty removes them, unless `FORCE_COLOR` is set and not
empty.

## Reference

[`docs/reference.md`](docs/reference.md) holds the details that this page leaves out:

- An example of each chip, what it shows, and the order in which a line that is too wide drops its chips
- The layout: what it holds, the default layout, and how the mod reads it from the plugin's store
- The limits of the mod, among them those of the agent rows, the git reads and the links
- What the mod reads, sends and stores, with the default options and with the usage line on

[`CHANGELOG.md`](CHANGELOG.md) lists the changes of each release, and the changes that no release holds yet.

## Uninstall

```sh
claude plugin uninstall statusline-mod@claude-statusline-mod
claude plugin marketplace remove claude-statusline-mod
```

The first line removes the plugin, and the second removes this repository from the marketplaces of Claude Code.

## License

Released under the MIT license. See [`LICENSE`](LICENSE) for the full text.
