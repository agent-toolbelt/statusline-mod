# Changelog

## Unreleased

- The options `hidden_chips` and `hidden_agent_chips` are removed. A chip that one of them hid shows again, the account
  email of `usage_account` included. The layout hides a chip, as [The layout](docs/reference.md#the-layout) of the
  reference describes.
- A layout decides the order of the chips, the hidden chips, the order of the drops and the glyphs of each line of the
  status line and of the rows of subagents and of teammates. A chip of the status line can stand on any of its lines.
- The rows of teammates show the mod's chips, and each agent row shows the chip `status`.
- The share of `context_tokens` on the status line counts against the window at which Claude Code compacts the
  conversation, which can be smaller than the model's window. The mod needs Claude Code 2.1.346 or later.
- The agent rows have the chip `description`, which shows the description of the agent's task. The chip starts hidden.

## 0.1.0

The first release.
