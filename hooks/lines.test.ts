import { expect, test } from 'claude-code/testing'

import type { GitFacts, LineLayout, PlaceFacts, SessionFacts } from '../types/index.d.ts'
import { DEFAULT_LAYOUT } from './layout.ts'
import { composeLine, placeChips, sessionChips, usageChips } from './lines.ts'
import type { Chip, Color } from './palette.ts'
import { span } from './palette.ts'
import { EMPTY_SESSION } from './state.ts'
import type { UsageView } from './usage.ts'

const [SESSION_LINE, PLACE_LINE, USAGE_LINE] = DEFAULT_LAYOUT.band.lines
const GLYPHS = DEFAULT_LAYOUT.band.glyphs

function facts(known: Partial<SessionFacts>): SessionFacts {
  return { ...EMPTY_SESSION, ...known }
}

function gitFacts(known: Partial<GitFacts>): GitFacts {
  return {
    ahead: 0,
    behind: 0,
    branch: null,
    commit: null,
    commonDir: null,
    filesAdded: 0,
    filesChanged: 0,
    filesRemoved: 0,
    isLinkedWorktree: false,
    isOnDefaultBranch: false,
    linesAdded: 0,
    linesRemoved: 0,
    repoName: null,
    stash: 0,
    state: null,
    subfolder: null,
    webUrl: null,
    ...known,
  }
}

const OUTSIDE: PlaceFacts = { cwd: '/home/u/projects/app', git: null, isMissing: false, link: null }

function usageView(known: Partial<UsageView>): UsageView {
  return { email: null, fable: null, failure: null, plan: null, session: null, spend: null, week: null, ...known }
}

const SESSION_23 = { isStale: false, percent: 23, resetsAt: null }
const MAX = usageView({ email: 'a@example.com', plan: 'Max 20x', session: SESSION_23 })

// The chip functions write no glyph, so a chip's text with its glyph is read off a line of the default layout.
function drawn(chips: readonly Chip[], line: LineLayout): Chip[] {
  return composeLine(chips, line, GLYPHS, Infinity)
}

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

  expect(textOf(drawn(sessionChips(facts(context), 0), SESSION_LINE), 'context_tokens')).toBe('⌸ 412K/1M (41%)')
})

test('the context chip keeps its place with dashes before a count', () => {
  const window = { contextPercent: null, contextTokens: null, contextWindow: 1000000 }

  expect(textOf(drawn(sessionChips(facts(window), 0), SESSION_LINE), 'context_tokens')).toBe('⌸ -/1M (-%)')
  expect(textOf(drawn(sessionChips(facts({ ...window, contextWindow: null }), 0), SESSION_LINE), 'context_tokens'))
    .toBe('⌸ -/- (-%)')
})

test('a model id with nothing left to draw gives no chip', () => {
  expect(textOf(sessionChips(facts({ model: 'claude-fable-5-2' }), 0), 'model')).toBe('Fable 5.2')
  expect(textOf(sessionChips(facts({ model: '\u{1b}\u{7}' }), 0), 'model')).toBeUndefined()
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

  expect(composeLine(chips, { ...SESSION_LINE, hidden: ['model'] }, GLYPHS, 49).map(chip => chip.name))
    .toEqual(['context_tokens', 'cache', 'cache_age', 'effort'])
})

test('the cwd chip shows outside a repository alone', () => {
  const inside = { ...OUTSIDE, git: gitFacts({ branch: 'feat/x', repoName: 'app' }) }

  expect(textOf(drawn(placeChips(OUTSIDE, '/home/u', false, 0), PLACE_LINE), 'cwd')).toBe('⌂ ~/projects/app')
  expect(textOf(drawn(placeChips(inside, '/home/u', false, 0), PLACE_LINE), 'cwd')).toBeUndefined()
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
  const chips = placeChips({ ...OUTSIDE, git }, null, false, 0)

  expect(composeLine(chips, PLACE_LINE, GLYPHS, 60).map(chip => chip.name))
    .toEqual(['branch', 'git_files', 'git_stash', 'git_sync', 'git_state'])
})

test('a repository with no readable branch keeps its other chips', () => {
  const chips = placeChips({ ...OUTSIDE, git: gitFacts({ stash: 1, state: 'merge' }) }, '/home/u', false, 0)

  expect(drawn(chips, PLACE_LINE).map(chip => chip.spans.map(part => part.text).join('')))
    .toEqual(['⌂ ~/projects/app', 'stash:1', 'merge'])
})

test('a missing directory shows its identity in red', () => {
  const { cwd } = OUTSIDE
  const gone = drawn(placeChips(
    { cwd, isMissing: true, kept: { branch: 'feat/x', repoName: 'app' }, link: null }, '/home/u', false, 0,
  ), PLACE_LINE)
  const bare = drawn(placeChips({ cwd, isMissing: true, kept: null, link: null }, '/home/u', false, 0), PLACE_LINE)

  expect(textOf(gone, 'branch')).toBe('⎇ app/feat/x')
  expect(colorsOf(gone, 'branch')).toEqual(['red'])
  expect(textOf(bare, 'cwd')).toBe('⌂ ~/projects/app')
  expect(colorsOf(bare, 'cwd')).toEqual(['red'])
})

test('the first chip shown carries the glyph, whose cells count against the width', () => {
  const chips = usageChips(MAX, 0)
  const line = { ...USAGE_LINE, hidden: ['usage_account'] }
  const shown = composeLine(chips, line, GLYPHS, 120)

  expect(shown[0]?.name).toBe('usage_plan')
  expect(shown[0]?.spans[0]).toEqual(span('⌁ ', 'comment'))
  // `Max 20x │ 5h:23%` is 16 cells, and the glyph takes two more.
  expect(composeLine(chips, line, GLYPHS, 17).map(chip => chip.name)).toEqual(['usage_session'])
})

test('a usage line that is too wide keeps its failure chip', () => {
  const chips = usageChips(usageView({ failure: { route: 'usage', status: 503 }, session: SESSION_23 }), 0)

  // `5h:23% │ usage:503` is 18 cells, and the glyph takes two more. The glyph and `usage:503` alone take 11, so at 5
  // cells the chip stays only where the drop order never names it.
  expect(composeLine(chips, USAGE_LINE, GLYPHS, 5).map(chip => chip.name)).toEqual(['usage_error'])
})

test('a budget below zero draws nothing', () => {
  expect(composeLine(usageChips(MAX, 0), USAGE_LINE, GLYPHS, 1)).toEqual([])
})

test('the account chip holds 32 characters and no control character', () => {
  const long = usageView({ email: 'abcdefghijklmnopqrstuvwxyz0123456789@example.com', session: SESSION_23 })
  const blank = usageView({ email: '  ', session: SESSION_23 })
  const controls = usageView({ email: '\u{1}\u{7}\u{1b}', session: SESSION_23 })

  expect(textOf(usageChips(long, 0), 'usage_account')).toBe('abcdefghijklmnopqrstuvwxyz012345')
  expect(usageChips(blank, 0).map(chip => chip.name)).toEqual(['usage_session'])
  expect(usageChips(controls, 0).map(chip => chip.name)).toEqual(['usage_session'])
})

test('the spend chip shows dollars and its reset', () => {
  // Eleven days after the clock's zero.
  const spend = { isStale: false, limitCents: 5000, percent: 24, resetsAt: 950400000, usedCents: 1200 }

  expect(textOf(usageChips(usageView({ spend }), 0), 'usage_spend')).toBe('spend:$12/$50 (24%) (11d)')
})
