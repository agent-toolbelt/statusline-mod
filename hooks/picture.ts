import type { Layout, LineLayout } from '../types/index.d.ts'
import { rowFit } from './agent.ts'
import { fitLayoutLine, lineGlyph, withGlyph } from './lines.ts'
import type { Chip, Span } from './palette.ts'
import { span } from './palette.ts'
import { SAMPLE_BAND, SAMPLE_ROW, SAMPLE_USAGE } from './sample.ts'

type Mark = 'hidden' | 'kept' | 'left' | 'missing'
type PictureChip = { mark: Mark; name: string; spans: readonly Span[] }
export type PictureLine = { chips: PictureChip[]; glyph: Span | null; heading: string }

type Pool = { glyphs: Readonly<Record<string, string>>; sample: ReadonlyMap<string, Chip> }

function byName(chips: readonly Chip[]): ReadonlyMap<string, Chip> {
  return new Map(chips.map(chip => [chip.name, chip]))
}

const WITH_USAGE: readonly Chip[] = [...SAMPLE_BAND, ...SAMPLE_USAGE]
const BAND_SAMPLE = byName(WITH_USAGE)
const ROW_SAMPLE = byName(SAMPLE_ROW)

// A layout can name a chip that the sample has none for, such as one that a newer version of the mod put into the
// shared store. It draws as its name, so that it can still be selected and moved. A hidden chip keeps its place, so
// that a key can show it again.
function pictureChip(
  name: string, line: LineLayout, pool: Pool, fitted: readonly Chip[],
): PictureChip {
  const chip = pool.sample.get(name)
  const sampled = chip === undefined ? null : withGlyph(chip, pool.glyphs[name] ?? '').spans
  if (line.hidden.includes(name)) {
    return { mark: 'hidden', name, spans: sampled ?? [span(name, 'comment')] }
  }
  if (sampled === null) {
    return { mark: 'missing', name, spans: [span(name, 'comment')] }
  }
  const kept = fitted.find(one => one.name === name)

  return kept === undefined ? { mark: 'left', name, spans: sampled } : { mark: 'kept', name, spans: kept.spans }
}

function pictureLine(
  heading: string, line: LineLayout, pool: Pool, fitted: readonly Chip[],
): PictureLine {
  return { chips: line.chips.map(name => pictureChip(name, line, pool, fitted)), glyph: lineGlyph(line), heading }
}

// Each line is fitted as the band or the row fits it, over the sample chips that the band would draw, so a chip that
// leaves at the sample width is one that the band drops at that width.
export function buildPicture(layout: Layout, width: number, hasUsageLine: boolean): PictureLine[] {
  const { band, rows } = layout
  const bandPool: Pool = { glyphs: band.glyphs, sample: BAND_SAMPLE }
  const rowPool: Pool = { glyphs: rows.glyphs, sample: ROW_SAMPLE }
  const drawn = hasUsageLine ? WITH_USAGE : SAMPLE_BAND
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
