import { expect, test } from 'claude-code/testing'

import { derivePlan, displayPath, formatDuration, formatTokens, modelLabel, planLabel } from './format.ts'

test('token counts change form at each unit boundary', () => {
  expect(formatTokens(999)).toBe('999')
  expect(formatTokens(1000)).toBe('1K')
  expect(formatTokens(1500)).toBe('1.5K')
  expect(formatTokens(9999)).toBe('10K')
  expect(formatTokens(999999)).toBe('999K')
  expect(formatTokens(1000000)).toBe('1M')
  expect(formatTokens(1500000)).toBe('1.5M')
  expect(formatTokens(12000000)).toBe('12M')
})

test('a token count on a decimal tie rounds up', () => {
  expect(formatTokens(1450)).toBe('1.5K')
  expect(formatTokens(1450000)).toBe('1.5M')
})

test('durations change form at one minute, one hour and one day', () => {
  expect(formatDuration(59999)).toBe('59s')
  expect(formatDuration(60000)).toBe('1m00s')
  expect(formatDuration(725000)).toBe('12m05s')
  expect(formatDuration(3600000)).toBe('1h00m')
  expect(formatDuration(86399000)).toBe('23h59m')
  expect(formatDuration(86400000)).toBe('1d')
  expect(formatDuration(302400000)).toBe('4d')
})

test('a model id reads as a family and a version', () => {
  expect(modelLabel('claude-fable-5-2')).toBe('Fable 5.2')
  expect(modelLabel('claude-haiku-4-5-20251001')).toBe('Haiku 4.5')
  expect(modelLabel('claude-3-5-sonnet-20241022')).toBe('Sonnet 3.5')
  expect(modelLabel('claude-sonnet-5[1m]')).toBe('Sonnet 5')
})

test('an id the rule cannot read stays as it is', () => {
  expect(modelLabel('gpt-6.2-astra')).toBe('gpt-6.2-astra')
  expect(modelLabel('claude-opus')).toBe('claude-opus')
  expect(modelLabel('claude-5-2')).toBe('claude-5-2')
  expect(modelLabel('claude-')).toBe('claude-')
})

test('the plan flags decide before the organization type', () => {
  expect(derivePlan('claude_team', true, false)).toBe('max')
  expect(derivePlan('claude_team', false, true)).toBe('pro')
  expect(derivePlan('claude_enterprise', false, false)).toBe('enterprise')
  expect(derivePlan(' Business ', null, null)).toBe('business')
  expect(derivePlan(null, false, false)).toBe('free')
  expect(derivePlan('claude_free', null, null)).toBe('free')
  expect(derivePlan('', null, null)).toBeNull()
})

test('the plan label takes its multiplier from the tier', () => {
  expect(planLabel('max', 'default_claude_max_20x')).toBe('Max 20x')
  expect(planLabel('max', ' DEFAULT_CLAUDE_MAX_5X ')).toBe('Max 5x')
  expect(planLabel('max', 'default_claude_max_x')).toBe('Max')
  expect(planLabel('max', '20x')).toBe('Max')
  expect(planLabel('pro', 'default_claude_pro')).toBe('Pro')
})

test('the home prefix folds at a path boundary alone', () => {
  expect(displayPath('/home/user/app', '/home/user')).toBe('~/app')
  expect(displayPath('/home/user', '/home/user')).toBe('~')
  expect(displayPath('/home/userx/app', '/home/user')).toBe('/home/userx/app')
})
