import type { Chip } from './palette.ts'
import { SEPARATOR } from './palette.ts'

// The East Asian Width classes W and F of Unicode 17, each run joined across unassigned code points. The emoji of
// the Basic Multilingual Plane are left to the emoji test, which knows them in any engine. Newer emoji stay here, so
// their width does not hang on the engine's Unicode version.
const WIDE: readonly (readonly [number, number])[] = [
  [0x1100, 0x115f], [0x2329, 0x232a], [0x2630, 0x2637], [0x268a, 0x268f], [0x2e80, 0x303e], [0x3041, 0x3247],
  [0x3250, 0xa4c6], [0xa960, 0xa97c], [0xac00, 0xd7a3], [0xf900, 0xfaff], [0xfe10, 0xfe19], [0xfe30, 0xfe6b],
  [0xff01, 0xff60], [0xffe0, 0xffe6], [0x16fe0, 0x1b2fb], [0x1d300, 0x1d376], [0x1f004, 0x1f004], [0x1f0cf, 0x1f0cf],
  [0x1f18e, 0x1f18e], [0x1f191, 0x1f19a], [0x1f1ae, 0x1f1ae], [0x1f200, 0x1f320], [0x1f32d, 0x1f335],
  [0x1f337, 0x1f37c], [0x1f37e, 0x1f393], [0x1f3a0, 0x1f3ca], [0x1f3cf, 0x1f3d3], [0x1f3e0, 0x1f3f0],
  [0x1f3f4, 0x1f3f4], [0x1f3f8, 0x1f43e], [0x1f440, 0x1f440], [0x1f442, 0x1f4fc], [0x1f4ff, 0x1f53d],
  [0x1f54b, 0x1f54e], [0x1f550, 0x1f567], [0x1f57a, 0x1f57a], [0x1f595, 0x1f596], [0x1f5a4, 0x1f5a4],
  [0x1f5fb, 0x1f64f], [0x1f680, 0x1f6c5], [0x1f6cc, 0x1f6cc], [0x1f6d0, 0x1f6d2], [0x1f6d5, 0x1f6df],
  [0x1f6eb, 0x1f6ec], [0x1f6f4, 0x1f6fc], [0x1f7da, 0x1f7f0], [0x1f90c, 0x1f93a], [0x1f93c, 0x1f945],
  [0x1f947, 0x1f9ff], [0x1fa70, 0x1fafa], [0x20000, 0x3fffd],
]

// The vowel and final jamo of Hangul join the syllable that a leading consonant starts.
const ZERO_WIDTH = /^[\p{Cc}\p{Cf}\p{Me}\p{Mn}\u{1160}-\u{11ff}\u{d7b0}-\u{d7ff}]$/u
const PICTURE = /^[\p{Emoji_Presentation}\p{Regional_Indicator}]$/u
const JOINED = /\u{200d}\p{Extended_Pictographic}/u

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

function isWide(codePoint: number): boolean {
  const range = WIDE.find(([, last]) => codePoint <= last)

  return range !== undefined && range[0] <= codePoint
}

// The first code point that takes space decides the width of its whole grapheme cluster. That width is two cells
// where the code point is wide or a picture, and where an emoji selector or a joined pictograph makes the cluster an
// emoji. A width per code point would measure a family emoji once for each of its members, and a terminal draws the
// family as a single picture.
function clusterWidth(cluster: string): number {
  const base = [...cluster].find(point => !ZERO_WIDTH.test(point))
  if (base === undefined) {
    return 0
  }
  const isDouble =
    isWide(base.codePointAt(0) ?? 0) || PICTURE.test(base) || cluster.includes('\u{fe0f}') || JOINED.test(cluster)

  return isDouble ? 2 : 1
}

export function cellWidth(text: string): number {
  let width = 0
  for (const { segment } of GRAPHEMES.segment(text)) {
    width += clusterWidth(segment)
  }
  return width
}

export function takeCells(text: string, cells: number): string {
  let kept = ''
  let used = 0
  for (const { segment } of GRAPHEMES.segment(text)) {
    const width = clusterWidth(segment)
    if (used + width > cells) {
      break
    }
    used += width
    kept += segment
  }
  return kept
}

export function chipWidth(chip: Chip): number {
  return chip.spans.reduce((sum, part) => sum + cellWidth(part.text), 0)
}

const SEPARATOR_WIDTH = cellWidth(SEPARATOR.text)

export function lineWidth(chips: readonly Chip[]): number {
  return chips.reduce((sum, chip) => sum + chipWidth(chip), SEPARATOR_WIDTH * Math.max(chips.length - 1, 0))
}

export function fitLine(chips: readonly Chip[], maxWidth: number, dropOrder: readonly string[]): Chip[] {
  let kept = chips.map(chip => ({ chip, width: chipWidth(chip) }))
  for (const name of dropOrder) {
    const total = kept.reduce((sum, item) => sum + item.width, 0) + SEPARATOR_WIDTH * Math.max(kept.length - 1, 0)
    if (total <= maxWidth) {
      break
    }
    kept = kept.filter(item => item.chip.name !== name)
  }
  return kept.map(item => item.chip)
}
