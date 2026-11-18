import { expect, test } from 'claude-code/testing'

import type { SessionFacts } from '../types/index.d.ts'
import { composeLine, SESSION_DROP, sessionChips } from './lines.ts'
import type { Chip, Color } from './palette.ts'
import { EMPTY_SESSION } from './state.ts'

function facts(known: Partial<SessionFacts>): SessionFacts {
  return { ...EMPTY_SESSION, ...known }
}

function textOf(chips: readonly Chip[], name: string): string | undefined {
  return chips.find(chip => chip.name === name)?.spans.map(part => part.text).join('')
}

function ageColor(cacheTtlMs: number | null, age: number): Color | null | undefined {
  const chips = sessionChips(facts({ cacheTtlMs, lastStepAt: 0 }), age)

  return chips.find(chip => chip.name === 'cache_age')?.spans.at(-1)?.color
}

test('the cache chip counts the written tokens and hides at zero', () => {
  expect(textOf(sessionChips(facts({ cacheCreation: 10, cacheRead: 80, input: 10 }), 0), 'cache')).toBe('cache:80%')
  expect(textOf(sessionChips(facts({ cacheCreation: 50, cacheRead: 0, input: 100 }), 0), 'cache')).toBeUndefined()
  expect(textOf(sessionChips(facts({ cacheCreation: 0, cacheRead: 1, input: 999 }), 0), 'cache')).toBeUndefined()
})

test('the cache age changes color at the marks of its lifetime', () => {
  expect(ageColor(300000, 239999)).toBe('comment')
  expect(ageColor(300000, 240000)).toBe('amber')
  expect(ageColor(300000, 299999)).toBe('amber')
  expect(ageColor(300000, 300000)).toBe('red')
  expect(ageColor(3600000, 2999999)).toBe('comment')
  expect(ageColor(3600000, 3000000)).toBe('amber')
  expect(ageColor(3600000, 3600000)).toBe('red')
  expect(ageColor(null, 299999)).toBe('comment')
  expect(ageColor(null, 300000)).toBe('amber')
  expect(ageColor(null, 3599999)).toBe('amber')
  expect(ageColor(null, 3600000)).toBe('red')
})

test('a cache age from a time ahead of the clock is absent', () => {
  expect(textOf(sessionChips(facts({ lastStepAt: 5000 }), 0), 'cache_age')).toBeUndefined()
  expect(textOf(sessionChips(facts({ lastStepAt: 5000 }), 5000), 'cache_age')).toBe('cache_age:0s')
})

test('the effort chip shows a known level alone', () => {
  expect(textOf(sessionChips(facts({ effort: 'high' }), 0), 'effort')).toBe('high')
  expect(textOf(sessionChips(facts({ effort: 'turbo' }), 0), 'effort')).toBeUndefined()
  expect(textOf(sessionChips(facts({ effort: '7' }), 0), 'effort')).toBeUndefined()
})

test('the context chip shows the engine\'s count', () => {
  const context = { contextPercent: 41, contextTokens: 412000, contextWindow: 1000000 }

  expect(textOf(sessionChips(facts(context), 0), 'context_tokens')).toBe('⌸ 412K/1M (41%)')
  expect(textOf(sessionChips(facts({ ...context, contextWindow: null }), 0), 'context_tokens')).toBeUndefined()
})

test('a model id with nothing left to draw gives no chip', () => {
  expect(textOf(sessionChips(facts({ model: 'claude-fable-5-2' }), 0), 'model')).toBe('Fable 5.2')
  expect(sessionChips(facts({ model: '\u{1b}\u{7}' }), 0)).toEqual([])
})

test('a hidden chip leaves before the fit', () => {
  const chips = sessionChips(facts({
    cacheCreation: 10,
    cacheRead: 80,
    contextPercent: 41,
    contextTokens: 412000,
    contextWindow: 1000000,
    effort: 'high',
    input: 10,
    lastStepAt: 0,
    model: 'claude-fable-5-2',
  }), 0)

  expect(composeLine(chips, new Set(['model']), 49, SESSION_DROP).map(chip => chip.name))
    .toEqual(['context_tokens', 'cache', 'cache_age', 'effort'])
})
