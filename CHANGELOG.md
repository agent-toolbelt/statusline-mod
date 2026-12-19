# Changelog

## Unreleased

- The options `hidden_chips` and `hidden_agent_chips` are removed. A chip that one of them hid shows again, the account
  email of `usage_account` included. The key `h` in the [chip editor](README.md#the-chip-editor), which the command
  `/chips` opens, hides such a chip again, the account email included.
- The command `/chips` opens the chip editor, a pane that shows the five lines of the layout as a picture with sample
  data and changes the layout with keys. The status line and the agent rows draw each edit at once. A `git_commit` or a
  `git_lines` that an edit shows draws later, with the next read of the session's directory, within 10 seconds.
- The chip editor takes a click and a drag in the desktop app and on the terminal in Claude Code's fullscreen layout. A
  click selects a line or a chip, a drag moves a chip in front of another chip or to the end of a line, and a drag of
  the heading of a line of the status line moves that line. In VS Code and in the mobile app each line and each chip of
  the picture is a button that selects it.
- A layout decides the order of the chips, the hidden chips, the order of the drops and the glyphs of each line of the
  status line and of the rows of subagents and of teammates. A chip of the status line can stand on any of its lines.
- The rows of teammates show the mod's chips, and each agent row shows the chip `status`.
- The share of `context_tokens` on the status line counts against the window at which Claude Code compacts the
  conversation, which can be smaller than the model's window. The mod needs Claude Code 2.1.346 or later.
- The agent rows have the chip `description`, which shows the description of the agent's task. The chip starts hidden.
- The status line has four more chips, which start hidden in the default layout: `session_time` with the time since the
  session started, `subfolder` with the session's directory below the top of the working tree, `git_commit` with the
  short hash and the age of the last commit, and `git_lines` with the lines that the working tree adds and removes
  against the last commit.

## 0.1.0

The first release.
