import type { SessionFacts } from '../types/index.d.ts'
import { fitLine } from './fit.ts'
import { formatDuration, formatTokens, modelLabel } from './format.ts'
import type { Chip, Color } from './palette.ts'
import { fillColor, span } from './palette.ts'

export const SESSION_DROP: readonly string[] = ['cache', 'cache_age', 'effort']

const FIVE_MINUTES = 300000
const ONE_HOUR = 3600000

function contextChip(facts: SessionFacts): Chip | null {
  const { contextPercent: percent, contextTokens: tokens, contextWindow: size } = facts
  if (percent === null || tokens === null || size === null || size <= 0) {
    return null
  }
  const share = Math.min(Math.max(percent, 0), 100)

  return {
    name: 'context_tokens',
    spans: [
      span('⌸ ', 'comment'),
      span(formatTokens(tokens), 'blue'),
      span('/', 'comment'),
      span(formatTokens(size), 'blue'),
      span(' (', 'comment'),
      span(`${Math.round(share)}%`, fillColor(share)),
      span(')', 'comment'),
    ],
  }
}

// The share counts the tokens written to the cache as well, so a turn that rebuilt the cache reads low.
function cacheChip(facts: SessionFacts): Chip | null {
  const read = Math.max(facts.cacheRead ?? 0, 0)
  const total = read + Math.max(facts.input ?? 0, 0) + Math.max(facts.cacheCreation ?? 0, 0)
  const share = total > 0 ? Math.floor((read * 100) / total) : 0

  return share > 0 ? { name: 'cache', spans: [span('cache:', 'comment'), span(`${share}%`, 'green')] } : null
}

// A known lifetime warns just ahead of its own expiry. An unknown one warns at the shorter lifetime and turns red
// only past the longer one, where the cache is gone for certain.
function ageMarks(lifetime: number | null): readonly [number, number] {
  if (lifetime === FIVE_MINUTES) {
    return [240000, FIVE_MINUTES]
  }
  if (lifetime === ONE_HOUR) {
    return [3000000, ONE_HOUR]
  }
  return [FIVE_MINUTES, ONE_HOUR]
}

function ageChip(facts: SessionFacts, now: number): Chip | null {
  if (facts.lastStepAt === null || now < facts.lastStepAt) {
    return null
  }
  const age = now - facts.lastStepAt
  const [warn, expire] = ageMarks(facts.cacheTtlMs)
  const color: Color = age >= expire ? 'red' : age >= warn ? 'amber' : 'comment'

  return { name: 'cache_age', spans: [span('cache_age:', 'comment'), span(formatDuration(age), color)] }
}

function modelChip(facts: SessionFacts): Chip | null {
  if (facts.model === null) {
    return null
  }
  const label = span(modelLabel(facts.model), 'magenta')

  return label.text === '' ? null : { name: 'model', spans: [label] }
}

const EFFORT_COLORS: ReadonlyMap<string, Color> = new Map([
  ['high', 'magenta'],
  ['low', 'comment'],
  ['max', 'magenta'],
  ['medium', 'comment'],
  ['xhigh', 'magenta'],
])

// A value outside the engine's levels, such as a number, is no level a person chose.
function effortChip(facts: SessionFacts): Chip | null {
  const level = facts.effort
  const color = level === null ? undefined : EFFORT_COLORS.get(level)

  return level === null || color === undefined ? null : { name: 'effort', spans: [span(level, color, true)] }
}

export function sessionChips(facts: SessionFacts, now: number): Chip[] {
  return [contextChip(facts), cacheChip(facts), ageChip(facts, now), modelChip(facts), effortChip(facts)]
    .filter(chip => chip !== null)
}

export function composeLine(
  chips: readonly Chip[], hidden: ReadonlySet<string>, maxWidth: number | undefined, dropOrder: readonly string[],
): Chip[] {
  return fitLine(chips.filter(chip => !hidden.has(chip.name)), maxWidth, dropOrder)
}
