import { expect, test } from 'claude-code/testing'

import { configPath, hasColor, hasTerminalLinks, isCustomEndpoint } from './environment.ts'

test('the custom endpoint rule errs toward the stock API', () => {
  expect(isCustomEndpoint({ ANTHROPIC_BASE_URL: 'https://gw.example' })).toBe(true)
  expect(isCustomEndpoint({ CLAUDE_CODE_USE_BEDROCK: '1' })).toBe(true)
  expect(isCustomEndpoint({})).toBe(false)
  expect(isCustomEndpoint({ ANTHROPIC_BASE_URL: 'https://api.anthropic.com/' })).toBe(false)
  expect(isCustomEndpoint({ ANTHROPIC_BASE_URL: ' HTTPS://API.CLAUDE.COM ' })).toBe(false)
  expect(isCustomEndpoint({ ANTHROPIC_BASE_URL: '  ' })).toBe(false)
  expect(isCustomEndpoint({ CLAUDE_CODE_USE_VERTEX: '0' })).toBe(false)
  expect(isCustomEndpoint({ CLAUDE_CODE_USE_VERTEX: 'false' })).toBe(false)
  expect(isCustomEndpoint({ CLAUDE_CODE_USE_VERTEX: 'off' })).toBe(false)
})

test('a terminal draws a link only where the list says', () => {
  expect(hasTerminalLinks({ FORCE_HYPERLINK: '1' })).toBe(true)
  expect(hasTerminalLinks({ TERM_PROGRAM: 'ghostty' })).toBe(true)
  expect(hasTerminalLinks({})).toBe(false)
  expect(hasTerminalLinks({ FORCE_HYPERLINK: 'false' })).toBe(false)
  expect(hasTerminalLinks({ FORCE_HYPERLINK: '0', TERM_PROGRAM: 'ghostty' })).toBe(false)
  expect(hasTerminalLinks({ TERM_PROGRAM: 'tmux' })).toBe(false)
})

test('FORCE_COLOR wins over NO_COLOR', () => {
  expect(hasColor({ NO_COLOR: '1' })).toBe(false)
  expect(hasColor({ FORCE_COLOR: '1', NO_COLOR: '1' })).toBe(true)
  expect(hasColor({ NO_COLOR: '' })).toBe(true)
})

test('the config file follows the config directory, then the home', () => {
  expect(configPath({ CLAUDE_CONFIG_DIR: '/c', HOME: '/h' })).toBe('/c/.claude.json')
  expect(configPath({ HOME: '/h' })).toBe('/h/.claude.json')
  expect(configPath({ USERPROFILE: 'C:\\Users\\a' })).toStartWith('C:\\Users\\a')
  expect(configPath({})).toBeNull()
})
