import { expect, test } from 'claude-code/testing'

import { readOptions } from './options.ts'

test('a chip list ignores spaces and empty names', () => {
  expect(readOptions({ hidden_chips: ' cache , effort,, ' }).hiddenChips).toEqual(new Set(['cache', 'effort']))
})

test('a git budget that is not above zero reads as 500', () => {
  expect(readOptions({ git_timeout_ms: 0 }).gitTimeoutMs).toBe(500)
  expect(readOptions({ git_timeout_ms: -5 }).gitTimeoutMs).toBe(500)
  expect(readOptions({ git_timeout_ms: 'x' }).gitTimeoutMs).toBe(500)
  expect(readOptions({ git_timeout_ms: 250 }).gitTimeoutMs).toBe(250)
})

test('a fetch interval that is not above zero reads as off', () => {
  expect(readOptions({ usage_fetch_interval_seconds: -1 }).usageIntervalSeconds).toBe(0)
  expect(readOptions({ usage_fetch_interval_seconds: NaN }).usageIntervalSeconds).toBe(0)
  expect(readOptions({ usage_fetch_interval_seconds: 30 }).usageIntervalSeconds).toBe(30)
})
