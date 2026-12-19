import type { Layout, LineLayout } from '../types/index.d.ts'
import { takeCells } from './fit.ts'
import { object, text } from './json.ts'
import { sanitize } from './palette.ts'

export const LAYOUT_KEY = 'layout'

// The description stands at the end of `chips` and first in `drop`, where `toLayout` puts a chip that a stored row
// does not name, so a stored layout and none give the same rows. Many agents of a session share one type, so the type
// tells a row apart least and is the first chip to drop among those that the row shows. The activity still reads after
// a cut, and each chip behind it in `drop` is one value, which reads only whole, so the row shortens the activity
// before it drops those chips. Where an agent works, its branch or its folder, tells less about the agent than its
// figures, so the place drops ahead of them. The status shows in each state of the agent, so it ends `drop`: each
// figure drops before it, and it drops before the name loses a cell.
const ROW: LineLayout = {
  chips: [
    'name', 'type', 'branch', 'cwd', 'status', 'activity', 'context_tokens', 'elapsed', 'model', 'effort',
    'description',
  ],
  drop: ['description', 'type', 'activity', 'branch', 'cwd', 'elapsed', 'effort', 'model', 'context_tokens', 'status'],
  glyph: '',
  hidden: ['description'],
}

// The defaults draw the band and the rows as the mod drew them before it read a layout. A chip that a later version
// adds goes into `chips` and `hidden` of its default line, so it starts hidden with a stored layout and without one.
export const DEFAULT_LAYOUT: Layout = {
  band: {
    glyphs: { branch: '⎇', context_tokens: '⌸', cwd: '⌂', git_lines: 'Δ', subfolder: '⌂' },
    lines: [
      {
        chips: ['context_tokens', 'cache', 'cache_age', 'model', 'effort', 'session_time'],
        drop: ['session_time', 'cache', 'cache_age', 'effort'],
        glyph: '',
        hidden: ['session_time'],
      },
      {
        chips: [
          'cwd', 'branch', 'git_files', 'git_stash', 'git_sync', 'git_state', 'git_worktree', 'subfolder', 'git_commit',
          'git_lines',
        ],
        drop: [
          'subfolder', 'git_commit', 'git_lines', 'git_worktree', 'git_stash', 'git_sync', 'git_state', 'git_files',
        ],
        glyph: '',
        hidden: ['subfolder', 'git_commit', 'git_lines'],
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
  const glyph = text(raw?.['glyph'])
  const hidden = strings(raw?.['hidden'])

  return chips === null || drop === null || glyph === null || hidden === null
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

// The name says which agent a row belongs to, so it never drops. The filter runs after `withUnnamed`, which puts each
// chip that the row does not name at the front of `drop`, `name` among them where the row leaves it out.
function rowLine(row: LineLayout, defaults: LineLayout): LineLayout {
  const line = withUnnamed(row, new Set(row.chips), defaults)

  return { ...line, drop: line.drop.filter(chip => chip !== 'name') }
}

// Four cells hold two emoji or a label such as `ctx:`.
const GLYPH_CELLS = 4

// A glyph joins the text of its chip, so it is cleaned as the text of a chip is.
function cleanGlyph(glyph: string): string {
  return takeCells(sanitize(glyph), GLYPH_CELLS)
}

function cleanLine(line: LineLayout): LineLayout {
  return { ...line, glyph: cleanGlyph(line.glyph) }
}

// A chip that a later version adds comes with its glyph, so the stored map goes over the default map. An entry that the
// store holds empty stays empty, and its chip draws no glyph.
function poolGlyphs(
  stored: Readonly<Record<string, string>>, defaults: Readonly<Record<string, string>>,
): Record<string, string> {
  const glyphs = Object.entries({ ...defaults, ...stored })

  return Object.fromEntries(glyphs.map(([name, glyph]) => [name, cleanGlyph(glyph)]))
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
      glyphs: poolGlyphs(band.glyphs, DEFAULT_LAYOUT.band.glyphs),
      lines: [
        cleanLine(withUnnamed(first, onBand, firstDefault)),
        cleanLine(withUnnamed(second, onBand, secondDefault)),
        cleanLine(withUnnamed(third, onBand, thirdDefault)),
      ],
    },
    rows: {
      glyphs: poolGlyphs(rows.glyphs, DEFAULT_LAYOUT.rows.glyphs),
      subagent: cleanLine(rowLine(rows.subagent, DEFAULT_LAYOUT.rows.subagent)),
      teammate: cleanLine(rowLine(rows.teammate, DEFAULT_LAYOUT.rows.teammate)),
    },
  }
}

export function shownChips(line: LineLayout): string[] {
  const hidden = new Set(line.hidden)

  return line.chips.filter(name => !hidden.has(name))
}

export function isShownOnBand(layout: Layout, chip: string): boolean {
  return layout.band.lines.some(line => shownChips(line).includes(chip))
}
