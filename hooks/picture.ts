import type { Layout, LineLayout } from '../types/index.d.ts'
import { rowFit } from './agent.ts'
import type { Selection } from './edits.ts'
import { cellWidth } from './fit.ts'
import { fitLayoutLine, lineGlyph, withGlyph } from './lines.ts'
import type { Chip, Color, Span } from './palette.ts'
import { HEX, SEPARATOR, span } from './palette.ts'
import { SAMPLE_BAND, SAMPLE_ROW, SAMPLE_USAGE } from './sample.ts'

export type Mark = 'hidden' | 'kept' | 'left' | 'missing' | 'off'
type PictureChip = { mark: Mark; name: string; spans: readonly Span[]; text: string }
export type PictureLine = { chips: PictureChip[]; glyph: Span | null; heading: string; isBandLine: boolean }

type Pool = {
  drawn: ReadonlySet<string>
  glyphs: Readonly<Record<string, string>>
  isBandLine: boolean
  sample: ReadonlyMap<string, Chip>
}

function byName(chips: readonly Chip[]): ReadonlyMap<string, Chip> {
  return new Map(chips.map(chip => [chip.name, chip]))
}

function namesOf(chips: readonly Chip[]): ReadonlySet<string> {
  return new Set(chips.map(chip => chip.name))
}

const WITH_USAGE: readonly Chip[] = [...SAMPLE_BAND, ...SAMPLE_USAGE]
const BAND_SAMPLE = byName(WITH_USAGE)
const ROW_SAMPLE = byName(SAMPLE_ROW)
const BAND_NAMES = namesOf(SAMPLE_BAND)
const ROW_NAMES = namesOf(SAMPLE_ROW)
const USAGE_NAMES = namesOf(WITH_USAGE)

// A layout can name a chip that the sample has none for, such as one that a newer version of the mod put into the
// shared store. It draws as its name, so that it can still be selected and moved. A hidden chip keeps its place, so
// that a key can show it again. A chip that the band draws at no width, such as a usage chip while the option
// usage_line is off, is absent from the fitted chips too, so the check for off goes ahead of the one for left, which
// would name the sample width as the cause.
function pictureChip(
  name: string, line: LineLayout, pool: Pool, fitted: readonly Chip[],
): Omit<PictureChip, 'text'> {
  const chip = pool.sample.get(name)
  const sampled = chip === undefined ? null : withGlyph(chip, pool.glyphs[name] ?? '').spans
  if (line.hidden.includes(name)) {
    return { mark: 'hidden', name, spans: sampled ?? [span(name, 'comment')] }
  }
  if (sampled === null) {
    return { mark: 'missing', name, spans: [span(name, 'comment')] }
  }
  if (!pool.drawn.has(name)) {
    return { mark: 'off', name, spans: sampled }
  }
  const kept = fitted.find(one => one.name === name)

  return kept === undefined ? { mark: 'left', name, spans: sampled } : { mark: 'kept', name, spans: kept.spans }
}

function pictureLine(
  heading: string, line: LineLayout, pool: Pool, fitted: readonly Chip[],
): PictureLine {
  return {
    chips: line.chips.map(name => pictureChip(name, line, pool, fitted)).map(chip => ({
      ...chip,
      text: chip.spans.map(part => part.text).join(''),
    })),
    glyph: lineGlyph(line),
    heading,
    isBandLine: pool.isBandLine,
  }
}

// Each line is fitted as the band or the row fits it, over the sample chips that the band would draw, so a chip that
// leaves at the sample width is one that the band drops at that width.
export function buildPicture(layout: Layout, width: number, hasUsageLine: boolean): PictureLine[] {
  const { band, rows } = layout
  const drawn = hasUsageLine ? WITH_USAGE : SAMPLE_BAND
  const bandPool: Pool = {
    drawn: hasUsageLine ? USAGE_NAMES : BAND_NAMES,
    glyphs: band.glyphs,
    isBandLine: true,
    sample: BAND_SAMPLE,
  }
  const rowPool: Pool = { drawn: ROW_NAMES, glyphs: rows.glyphs, isBandLine: false, sample: ROW_SAMPLE }
  const fitRow = rowFit(SAMPLE_ROW, rows.glyphs)
  const bandLine = (heading: string, line: LineLayout) =>
    pictureLine(heading, line, bandPool, fitLayoutLine(drawn, line, band.glyphs, width))
  const rowLine = (heading: string, line: LineLayout) =>
    pictureLine(heading, line, rowPool, fitLayoutLine(SAMPLE_ROW, line, rows.glyphs, width, fitRow))
  const [first, second, third] = band.lines

  return [
    bandLine('Line 1', first),
    bandLine('Line 2', second),
    bandLine('Line 3', third),
    rowLine('Subagent row', rows.subagent),
    rowLine('Teammate row', rows.teammate),
  ]
}

export type RunPart = { color: string | null; isBold: boolean; text: string }

export type RunLook =
  | { isSelected: boolean; kind: 'chip'; parts: readonly RunPart[] }
  | { isSelected: boolean; isStruck: boolean; kind: 'dim' }
  | { isSelected: boolean; kind: 'heading' }
  | { color: string | null; kind: 'text' }

export type Run = { cells: number; look: RunLook; stop: Selection | null; text: string }

export type PictureRow = { isBandLine: boolean; line: number; runs: readonly Run[] }

// The rows of the five lines from the first, with null for the empty row between two lines.
export type PictureRows = readonly (PictureRow | null)[]

// `chip` and `line` name the stop that the pointer carried. `toLine` is the line that takes a placed chip, or the line
// whose place a moved line takes.
export type PointerAct =
  | { act: 'line'; line: number; toLine: number }
  | { act: 'place'; before: string | null; chip: string; line: number; toLine: number }
  | { act: 'select'; chip: string | null; line: number }

function hexOf(color: Color | null): string | null {
  return color === null ? null : HEX[color]
}

function textRun(text: string, color: string | null): Run {
  return { cells: cellWidth(text), look: { color, kind: 'text' }, stop: null, text }
}

const SEPARATOR_RUN = textRun(SEPARATOR.text, hexOf(SEPARATOR.color))

function chipLook(chip: PictureChip, isSelected: boolean): RunLook {
  if (chip.mark === 'hidden' || chip.mark === 'left' || chip.mark === 'off') {
    return { isSelected, isStruck: chip.mark === 'hidden', kind: 'dim' }
  }
  const parts = chip.spans.map(part => ({
    color: hexOf(part.color),
    isBold: part.isBold,
    text: part.text,
  }))

  return { isSelected, kind: 'chip', parts }
}

function chipRun(chip: PictureChip, line: number, selection: Selection): Run {
  const { text } = chip
  const isSelected = selection.line === line && selection.chip === chip.name

  return { cells: cellWidth(text), look: chipLook(chip, isSelected), stop: { chip: chip.name, line }, text }
}

function cellsOf(runs: readonly Run[]): number {
  return runs.reduce((sum, run) => sum + run.cells, 0)
}

// The module draws each row as one line that does not wrap, so a chip wider than the width stands on a row of its own,
// and the client cuts it at the edge.
function lineRows(picture: PictureLine, line: number, selection: Selection, width: number): PictureRow[] {
  const { chips, glyph } = picture
  const heading: Run = {
    cells: cellWidth(picture.heading),
    look: { isSelected: selection.line === line && selection.chip === null, kind: 'heading' },
    stop: { chip: null, line },
    text: picture.heading,
  }
  let row: Run[] = [heading, textRun(' ', null), ...(glyph === null ? [] : [textRun(glyph.text, hexOf(glyph.color))])]
  const rows = [row]
  for (const [at, chip] of chips.entries()) {
    const run = chipRun(chip, line, selection)
    const joined = at === 0 ? [run] : [SEPARATOR_RUN, run]
    if (cellsOf(row) + cellsOf(joined) <= width) {
      row.push(...joined)
    } else {
      row = [run]
      rows.push(row)
    }
  }
  return rows.map(runs => ({ isBandLine: picture.isBandLine, line, runs }))
}

export function pictureRows(picture: readonly PictureLine[], selection: Selection, width: number): PictureRows {
  return picture.flatMap((line, index) => [...(index === 0 ? [] : [null]), ...lineRows(line, index, selection, width)])
}
