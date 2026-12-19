import type { EditorState, Layout, LineLayout } from '../types/index.d.ts'

export type Selection = Pick<EditorState, 'chip' | 'line'>
export type Edit = { layout: Layout; selection: Selection }

const LINES = [0, 1, 2, 3, 4]
const LAST_BAND_LINE = 2

// 160 cells hold each sample line with its default glyphs, and the steps of 20 pass the common widths of a terminal.
export const WIDEST = 160
const NARROWEST = 40
const WIDTH_STEP = 20

export function lineOf(layout: Layout, line: number): LineLayout {
  const found = [...layout.band.lines, layout.rows.subagent, layout.rows.teammate][line]
  if (found === undefined) {
    throw new RangeError(`A layout has no line ${line}`)
  }
  return found
}

// `toLayout` answers `DEFAULT_LAYOUT` itself for a store with no layout, and a change of that object would change the
// defaults of each later read. An edit thus builds each part that it changes anew.
function withLine(layout: Layout, line: number, value: LineLayout): Layout {
  if (line === 3) {
    return { ...layout, rows: { ...layout.rows, subagent: value } }
  }
  if (line === 4) {
    return { ...layout, rows: { ...layout.rows, teammate: value } }
  }
  const [first, second, third] = layout.band.lines
  const lines: Layout['band']['lines'] = [
    line === 0 ? value : first,
    line === 1 ? value : second,
    line === 2 ? value : third,
  ]

  return { ...layout, band: { ...layout.band, lines } }
}

export function heldSelection(layout: Layout, selection: Selection): Selection {
  const { chip, line } = selection

  return chip === null || lineOf(layout, line).chips.includes(chip) ? selection : { chip: null, line }
}

// A hidden chip is a stop too, so that a person can select it and show it again.
function stops(layout: Layout): Selection[] {
  return LINES.flatMap(line => [{ chip: null, line }, ...lineOf(layout, line).chips.map(chip => ({ chip, line }))])
}

export function stepStop(layout: Layout, selection: Selection, by: -1 | 1): Selection {
  const held = heldSelection(layout, selection)
  const all = stops(layout)
  const index = all.findIndex(stop => stop.chip === held.chip && stop.line === held.line)

  return all[index + by] ?? held
}

export function stepLine(selection: Selection, by: -1 | 1): Selection {
  const line = selection.line + by

  return LINES.includes(line) ? { chip: null, line } : selection
}

// A selection whose chip another session moved off its line reads as the line. The edit changes nothing then and
// answers that line, which the picture marks, so the next press acts on what the person sees. An act answers null
// where it changes nothing.
function editHeld(
  layout: Layout,
  selection: Selection,
  onChip: (chip: string, line: LineLayout) => Edit | null,
  onLine: (line: LineLayout) => Edit | null = () => null,
): Edit {
  const held = heldSelection(layout, selection)
  if (held.chip !== selection.chip) {
    return { layout, selection: held }
  }
  const line = lineOf(layout, held.line)
  const next = held.chip === null ? onLine(line) : onChip(held.chip, line)

  return next ?? { layout, selection: held }
}

// An index of -1, from a name that the list lacks, and a neighbor past either end answer null.
function swapped(names: readonly string[], index: number, by: -1 | 1): string[] | null {
  const name = names[index]
  const neighbor = names[index + by]
  if (name === undefined || neighbor === undefined) {
    return null
  }
  return names.map((each, at) => (at === index ? neighbor : at === index + by ? name : each))
}

function switched(names: readonly string[], name: string): string[] {
  return names.includes(name) ? names.filter(each => each !== name) : [...names, name]
}

// A `before` that another session took off the line puts the chip at the end. Its index of -1 as a place would put the
// chip in front of the last name.
function inserted(names: readonly string[], chip: string, before: string | null): string[] {
  const index = before === null ? -1 : names.indexOf(before)

  return index === -1 ? [...names, chip] : [...names.slice(0, index), chip, ...names.slice(index)]
}

// The chips of the band and of the rows come from two pools, so a line moves and a chip changes its line inside the
// band alone.
function bandLineBy(line: number, by: -1 | 1): number | null {
  const target = line + by

  return line <= LAST_BAND_LINE && target >= 0 && target <= LAST_BAND_LINE ? target : null
}

function moveBandLine(layout: Layout, line: number, by: -1 | 1): Edit | null {
  const target = bandLineBy(line, by)
  if (target === null) {
    return null
  }
  return {
    layout: withLine(withLine(layout, line, lineOf(layout, target)), target, lineOf(layout, line)),
    selection: { chip: null, line: target },
  }
}

// A chip keeps its hidden state and its pin on its new line. A chip that can drop leaves first there, so that a chip
// that arrives pushes no chip of that line off a narrow band.
function enterLine(layout: Layout, chip: string, from: number, to: number, before: string | null): Edit {
  const left = lineOf(layout, from)
  const entered = lineOf(layout, to)
  const others = (names: readonly string[]) => names.filter(name => name !== chip)
  const without = withLine(layout, from, {
    ...left,
    chips: others(left.chips),
    drop: others(left.drop),
    hidden: others(left.hidden),
  })

  return {
    layout: withLine(without, to, {
      chips: inserted(entered.chips, chip, before),
      drop: left.drop.includes(chip) ? [chip, ...entered.drop] : entered.drop,
      glyph: entered.glyph,
      hidden: left.hidden.includes(chip) ? [...entered.hidden, chip] : entered.hidden,
    }),
    selection: { chip, line: to },
  }
}

function changeLine(layout: Layout, chip: string, from: number, by: -1 | 1, place: 'end' | 'start'): Edit | null {
  const to = bandLineBy(from, by)
  if (to === null) {
    return null
  }
  return enterLine(layout, chip, from, to, place === 'start' ? lineOf(layout, to).chips[0] ?? null : null)
}

export function moveSelected(layout: Layout, selection: Selection, by: -1 | 1): Edit {
  return editHeld(
    layout,
    selection,
    (chip, line) => {
      const chips = swapped(line.chips, line.chips.indexOf(chip), by)
      // A chip walks on across the end of a band line, so that `j` and `k` alone reach each place of the band, and the
      // start of the line below and the end of the line above make `k` undo a `j`.
      return chips === null
        ? changeLine(layout, chip, selection.line, by, by === 1 ? 'start' : 'end')
        : { layout: withLine(layout, selection.line, { ...line, chips }), selection }
    },
    () => moveBandLine(layout, selection.line, by),
  )
}

export function moveToBandLine(layout: Layout, selection: Selection, by: -1 | 1): Edit {
  return editHeld(
    layout,
    selection,
    chip => changeLine(layout, chip, selection.line, by, 'end'),
    () => moveBandLine(layout, selection.line, by),
  )
}

// The chip leaves its old place before the place counts, so a chip lands in front of `before` in either direction. A
// chip enters another line inside the band alone, as the two pools of `bandLineBy` rule.
export function placeChip(layout: Layout, selection: Selection, toLine: number, before: string | null): Edit {
  return editHeld(layout, selection, (chip, line) => {
    if (toLine === selection.line) {
      const chips = inserted(line.chips.filter(name => name !== chip), chip, before)

      return { layout: withLine(layout, toLine, { ...line, chips }), selection: { chip, line: toLine } }
    }
    return selection.line <= LAST_BAND_LINE && toLine <= LAST_BAND_LINE
      ? enterLine(layout, chip, selection.line, toLine, before)
      : null
  })
}

export function placeBandLine(layout: Layout, selection: Selection, toLine: number): Edit {
  return editHeld(layout, selection, () => null, line => {
    if (selection.line > LAST_BAND_LINE) {
      return null
    }
    // The tuple type of `band.lines` holds three lines by place, which a filter and a splice of the array would lose.
    const [first, second, third] = layout.band.lines
    const [earlier, later]: [LineLayout, LineLayout] = selection.line === 0
      ? [second, third]
      : selection.line === 1 ? [first, third] : [first, second]
    const lines: Layout['band']['lines'] = toLine === 0
      ? [line, earlier, later]
      : toLine === 1 ? [earlier, line, later] : [earlier, later, line]

    return { layout: { ...layout, band: { ...layout.band, lines } }, selection: { chip: null, line: toLine } }
  })
}

export function switchHidden(layout: Layout, selection: Selection): Edit {
  return editHeld(layout, selection, (chip, line) => ({
    layout: withLine(layout, selection.line, { ...line, hidden: switched(line.hidden, chip) }),
    selection,
  }))
}

export function stepDrop(layout: Layout, selection: Selection, by: -1 | 1): Edit {
  return editHeld(layout, selection, (chip, line) => {
    const drop = swapped(line.drop, line.drop.indexOf(chip), by)

    return drop === null ? null : { layout: withLine(layout, selection.line, { ...line, drop }), selection }
  })
}

// A chip that loses its pin joins the end of `drop`, so it leaves last. The read of a layout keeps `name` out of `drop`
// of a row, because the name says which agent a row belongs to.
export function switchPin(layout: Layout, selection: Selection): Edit {
  return editHeld(layout, selection, (chip, line) =>
    selection.line > LAST_BAND_LINE && chip === 'name'
      ? null
      : { layout: withLine(layout, selection.line, { ...line, drop: switched(line.drop, chip) }), selection })
}

// An empty text stays in the map and draws no glyph, where an entry taken out would bring the default glyph back at the
// next read. The write of an edit takes `toLayout` of it, which cleans the glyph and cuts it to its cells.
export function setGlyph(layout: Layout, selection: Selection, glyph: string): Edit {
  return editHeld(
    layout,
    selection,
    chip => ({
      layout: selection.line <= LAST_BAND_LINE
        ? { ...layout, band: { ...layout.band, glyphs: { ...layout.band.glyphs, [chip]: glyph } } }
        : { ...layout, rows: { ...layout.rows, glyphs: { ...layout.rows.glyphs, [chip]: glyph } } },
      selection,
    }),
    line => ({ layout: withLine(layout, selection.line, { ...line, glyph }), selection }),
  )
}

export function glyphOf(layout: Layout, selection: Selection): string {
  const { chip, line } = selection
  if (chip === null) {
    return lineOf(layout, line).glyph
  }
  const glyphs = line <= LAST_BAND_LINE ? layout.band.glyphs : layout.rows.glyphs

  return glyphs[chip] ?? ''
}

export function stepWidth(width: number, by: -1 | 1): number {
  return Math.min(Math.max(width + WIDTH_STEP * by, NARROWEST), WIDEST)
}
