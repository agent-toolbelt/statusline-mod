import { expect, test } from 'claude-code/testing'

import { cellWidth, fitLine, takeCells } from './fit.ts'
import type { Chip } from './palette.ts'
import { span } from './palette.ts'

function chip(name: string, text: string): Chip {
  return { name, spans: [span(text)] }
}

const THREE = [chip('keep', 'aaaa'), chip('first', 'bbbb'), chip('second', 'cccc')]
const ORDER = ['first', 'second']

test('wide text, marks and joined emoji measure in cells', () => {
  expect(cellWidth('界界')).toBe(4)
  expect(cellWidth('e\u{301}')).toBe(1)
  expect(cellWidth('\u{2764}\u{fe0f}')).toBe(2)
  expect(cellWidth('\u{1F468}\u{200d}\u{1F469}')).toBe(2)
  expect(cellWidth('\u{1F1E9}\u{1F1EA}')).toBe(2)
})

test('the mod\'s own glyphs are one cell each', () => {
  expect(cellWidth('│⎇⌸⌂⌁')).toBe(5)
})

test('a cut never splits a cluster', () => {
  expect(takeCells('abc', 2)).toBe('ab')
  expect(takeCells('界界界', 5)).toBe('界界')
  expect(takeCells('a界', 2)).toBe('a')
  expect(takeCells('e\u{301}x', 1)).toBe('e\u{301}')
  expect(takeCells('\u{1F468}\u{200d}\u{1F469}', 1)).toBe('')
  expect(takeCells('abc', -3)).toBe('')
})

test('a line one cell too wide drops the first chip of the order alone', () => {
  expect(fitLine(THREE, 18, ORDER).map(kept => kept.name)).toEqual(['keep', 'first', 'second'])
  expect(fitLine(THREE, 17, ORDER).map(kept => kept.name)).toEqual(['keep', 'second'])
})

test('a line drops chips until it fits', () => {
  expect(fitLine(THREE, 4, ORDER).map(kept => kept.name)).toEqual(['keep'])
})

test('a chip outside the order never drops, and no width drops nothing', () => {
  expect(fitLine([chip('keep', 'x'.repeat(50))], 10, ['other']).map(kept => kept.name)).toEqual(['keep'])
  expect(fitLine(THREE, undefined, ORDER).map(kept => kept.name)).toEqual(['keep', 'first', 'second'])
})
