import { expect, test } from 'claude-code/testing'

import type { GitFacts, PlaceFacts, SessionFacts } from '../types/index.d.ts'
import { composeLine, PLACE_DROP, placeChips, SESSION_DROP, sessionChips } from './lines.ts'
import type { Chip, Color } from './palette.ts'
import { EMPTY_SESSION } from './state.ts'

function facts(known: Partial<SessionFacts>): SessionFacts {
  return { ...EMPTY_SESSION, ...known }
}

function gitFacts(known: Partial<GitFacts>): GitFacts {
  return {
    ahead: 0,
    behind: 0,
    branch: null,
    commonDir: null,
    filesAdded: 0,
    filesChanged: 0,
    filesRemoved: 0,
    isLinkedWorktree: false,
    isOnDefaultBranch: false,
    repoName: null,
    stash: 0,
    state: null,
    webUrl: null,
    ...known,
  }
}

const OUTSIDE: PlaceFacts = { cwd: '/home/u/projects/app', git: null, isMissing: false, remote: null }

function textOf(chips: readonly Chip[], name: string): string | undefined {
  return chips.find(chip => chip.name === name)?.spans.map(part => part.text).join('')
}

function colorsOf(chips: readonly Chip[], name: string): (Color | null)[] {
  return [...new Set(chips.find(chip => chip.name === name)?.spans.map(part => part.color))]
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

test('the cwd chip shows outside a repository alone', () => {
  const inside = { ...OUTSIDE, git: gitFacts({ branch: 'feat/x', repoName: 'app' }) }

  expect(textOf(placeChips(OUTSIDE, '/home/u', false), 'cwd')).toBe('⌂ ~/projects/app')
  expect(textOf(placeChips(inside, '/home/u', false), 'cwd')).toBeUndefined()
})

test('the place line drops in its order', () => {
  const git = gitFacts({
    ahead: 1,
    behind: 2,
    branch: 'feat/x',
    filesAdded: 2,
    filesChanged: 3,
    filesRemoved: 1,
    isLinkedWorktree: true,
    repoName: 'app',
    stash: 1,
    state: 'rebase',
  })
  // `⎇ app/feat/x │ +2 -1 ~3 │ stash:1 │ sync:+1/-2 │ rebase │ gwt` is 61 cells.
  const chips = placeChips({ ...OUTSIDE, git }, null, false)

  expect(composeLine(chips, new Set(), 60, PLACE_DROP).map(chip => chip.name))
    .toEqual(['branch', 'git_files', 'git_stash', 'git_sync', 'git_state'])
})

test('a repository with no readable branch keeps its other chips', () => {
  const chips = placeChips({ ...OUTSIDE, git: gitFacts({ stash: 1, state: 'merge' }) }, '/home/u', false)

  expect(chips.map(chip => chip.spans.map(part => part.text).join('')))
    .toEqual(['⌂ ~/projects/app', 'stash:1', 'merge'])
})

test('a missing directory shows its identity in red and no count', () => {
  const git = gitFacts({ branch: 'feat/x', filesAdded: 2, repoName: 'app' })
  const gone = placeChips({ ...OUTSIDE, git, isMissing: true }, '/home/u', false)
  const bare = placeChips({ ...OUTSIDE, isMissing: true }, '/home/u', false)

  expect(textOf(gone, 'branch')).toBe('⎇ app/feat/x')
  expect(colorsOf(gone, 'branch')).toEqual(['red'])
  expect(textOf(gone, 'git_files')).toBeUndefined()
  expect(textOf(bare, 'cwd')).toBe('⌂ ~/projects/app')
  expect(colorsOf(bare, 'cwd')).toEqual(['red'])
})
