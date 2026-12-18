import type { Layout, LineLayout } from '../types/index.d.ts'
import { object } from './json.ts'

export const LAYOUT_KEY = 'layout'

const ROW: LineLayout = {
  chips: ['name', 'type', 'branch', 'cwd', 'status', 'activity', 'context_tokens', 'elapsed', 'model', 'effort'],
  drop: ['type', 'activity', 'branch', 'cwd', 'elapsed', 'effort', 'model', 'context_tokens', 'status'],
  glyph: '',
  hidden: [],
}

// The defaults draw the band and the rows as the mod drew them before it read a layout. A chip that a later version
// adds goes into `chips` and `hidden` of its default line, so it starts hidden with a stored layout and without one.
export const DEFAULT_LAYOUT: Layout = {
  band: {
    glyphs: { branch: '⎇', context_tokens: '⌸', cwd: '⌂' },
    lines: [
      {
        chips: ['context_tokens', 'cache', 'cache_age', 'model', 'effort'],
        drop: ['cache', 'cache_age', 'effort'],
        glyph: '',
        hidden: [],
      },
      {
        chips: ['cwd', 'branch', 'git_files', 'git_stash', 'git_sync', 'git_state', 'git_worktree'],
        drop: ['git_worktree', 'git_stash', 'git_sync', 'git_state', 'git_files'],
        glyph: '',
        hidden: [],
      },
      {
        chips: [
          'usage_account', 'usage_plan', 'usage_session', 'usage_week', 'usage_fable', 'usage_spend', 'usage_error',
        ],
        // `usage_error` is the one sign of a route that fails with no fetched answer, so the order leaves it out.
        drop: ['usage_plan', 'usage_account', 'usage_spend', 'usage_fable', 'usage_week', 'usage_session'],
        glyph: '⌁',
        hidden: [],
      },
    ],
  },
  rows: { glyphs: { branch: '⎇', cwd: '⌂' }, subagent: ROW, teammate: ROW },
}

function strings(value: unknown): string[] | null {
  return Array.isArray(value) && value.every(item => typeof item === 'string') ? [...value] : null
}

function glyphMap(value: unknown): Record<string, string> | null {
  const raw = object(value)
  if (raw === null) {
    return null
  }
  const entries = Object.entries(raw)

  return entries.every((entry): entry is [string, string] => typeof entry[1] === 'string')
    ? Object.fromEntries(entries)
    : null
}

function lineLayout(value: unknown): LineLayout | null {
  const raw = object(value)
  const chips = strings(raw?.['chips'])
  const drop = strings(raw?.['drop'])
  const glyph = raw?.['glyph']
  const hidden = strings(raw?.['hidden'])

  return chips === null || drop === null || typeof glyph !== 'string' || hidden === null
    ? null
    : { chips, drop, glyph, hidden }
}

function bandLines(value: unknown): Layout['band']['lines'] | null {
  if (!Array.isArray(value) || value.length !== 3) {
    return null
  }
  const [first, second, third] = value.map(lineLayout)

  return first && second && third ? [first, second, third] : null
}

// A person can edit the store's file by hand, and the sessions of other versions of the mod share it. A member of
// another type would throw in a render hook at each draw, so a value that lacks a part of the shape reads as no layout.
// The answer is built anew from the checked members, so the state holds no member that the type lacks.
function storedLayout(value: unknown): Layout | null {
  const raw = object(value)
  const band = object(raw?.['band'])
  const rows = object(raw?.['rows'])
  const bandGlyphs = glyphMap(band?.['glyphs'])
  const lines = bandLines(band?.['lines'])
  const rowGlyphs = glyphMap(rows?.['glyphs'])
  const subagent = lineLayout(rows?.['subagent'])
  const teammate = lineLayout(rows?.['teammate'])
  if (bandGlyphs === null || lines === null || rowGlyphs === null || subagent === null || teammate === null) {
    return null
  }
  return { band: { glyphs: bandGlyphs, lines }, rows: { glyphs: rowGlyphs, subagent, teammate } }
}

// A chip that the layout does not name would stand on no line, where no edit can show it. It joins the end of its
// default line hidden, so it moves no chip that a person arranged. It leaves first, so a person who shows it later
// loses no arranged chip to it on a line that is too wide. A name that `hidden` or `drop` holds already is added again,
// because a second name of a chip changes nothing.
function withUnnamed(line: LineLayout, named: ReadonlySet<string>, defaults: LineLayout): LineLayout {
  const unnamed = defaults.chips.filter(chip => !named.has(chip))

  return {
    chips: [...line.chips, ...unnamed],
    drop: [...unnamed, ...line.drop],
    glyph: line.glyph,
    hidden: [...line.hidden, ...unnamed],
  }
}

export function toLayout(value: unknown): Layout {
  const stored = storedLayout(value)
  if (stored === null) {
    return DEFAULT_LAYOUT
  }
  const { band, rows } = stored
  const [first, second, third] = band.lines
  const [firstDefault, secondDefault, thirdDefault] = DEFAULT_LAYOUT.band.lines
  // Chips move between the lines of the band, so a band chip is named on whichever line names it.
  const onBand = new Set(band.lines.flatMap(line => line.chips))

  return {
    band: {
      glyphs: band.glyphs,
      lines: [
        withUnnamed(first, onBand, firstDefault),
        withUnnamed(second, onBand, secondDefault),
        withUnnamed(third, onBand, thirdDefault),
      ],
    },
    rows: {
      glyphs: rows.glyphs,
      subagent: withUnnamed(rows.subagent, new Set(rows.subagent.chips), DEFAULT_LAYOUT.rows.subagent),
      teammate: withUnnamed(rows.teammate, new Set(rows.teammate.chips), DEFAULT_LAYOUT.rows.teammate),
    },
  }
}
