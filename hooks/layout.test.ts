import { expect, test } from 'claude-code/testing'

import type { Layout, LineLayout } from '../types/index.d.ts'
import { DEFAULT_LAYOUT, toLayout } from './layout.ts'

const [FIRST, SECOND, THIRD] = DEFAULT_LAYOUT.band.lines
const FIRST_WITHOUT_MODEL: LineLayout = {
  ...FIRST,
  chips: ['context_tokens', 'cache', 'cache_age', 'effort', 'session_time'],
}

test('a chip that a layout does not name stands hidden at the end of its default line', () => {
  const stored: Layout = {
    ...DEFAULT_LAYOUT,
    band: { ...DEFAULT_LAYOUT.band, lines: [FIRST_WITHOUT_MODEL, SECOND, THIRD] },
  }

  expect(toLayout(stored).band.lines[0]).toEqual({
    chips: ['context_tokens', 'cache', 'cache_age', 'effort', 'session_time', 'model'],
    drop: ['model', 'session_time', 'cache', 'cache_age', 'effort'],
    glyph: '',
    hidden: ['session_time', 'model'],
  })
})

test('a chip that another band line names stays off its default line', () => {
  const secondWithModel: LineLayout = { ...SECOND, chips: [...SECOND.chips, 'model'] }
  const stored: Layout = {
    ...DEFAULT_LAYOUT,
    band: { ...DEFAULT_LAYOUT.band, lines: [FIRST_WITHOUT_MODEL, secondWithModel, THIRD] },
  }

  expect(toLayout(stored).band.lines[0]).toEqual({
    chips: ['context_tokens', 'cache', 'cache_age', 'effort', 'session_time'],
    drop: ['session_time', 'cache', 'cache_age', 'effort'],
    glyph: '',
    hidden: ['session_time'],
  })
})

test('a chip that a row does not name stands hidden at the end of the row', () => {
  const subagent: LineLayout = {
    ...DEFAULT_LAYOUT.rows.subagent,
    chips: [
      'name', 'type', 'branch', 'cwd', 'status', 'activity', 'context_tokens', 'elapsed', 'effort', 'description',
    ],
    drop: ['description', 'type', 'activity', 'branch', 'cwd', 'elapsed', 'effort', 'context_tokens', 'status'],
  }
  const stored: Layout = { ...DEFAULT_LAYOUT, rows: { ...DEFAULT_LAYOUT.rows, subagent } }

  expect(toLayout(stored).rows.subagent).toEqual({
    chips: [
      'name', 'type', 'branch', 'cwd', 'status', 'activity', 'context_tokens', 'elapsed', 'effort', 'description',
      'model',
    ],
    drop: [
      'model', 'description', 'type', 'activity', 'branch', 'cwd', 'elapsed', 'effort', 'context_tokens', 'status',
    ],
    glyph: '',
    hidden: ['description', 'model'],
  })
})
