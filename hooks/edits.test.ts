import { expect, test } from 'claude-code/testing'

import type { Layout } from '../types/index.d.ts'
import type { Selection } from './edits.ts'
import {
  moveSelected, moveToBandLine, placeChip, setGlyph, stepDrop, stepLine, stepStop, switchHidden, switchPin,
} from './edits.ts'
import { DEFAULT_LAYOUT, toLayout } from './layout.ts'

const [FIRST, SECOND, THIRD] = DEFAULT_LAYOUT.band.lines
const CACHE: Selection = { chip: 'cache', line: 0 }

function withBandLines(lines: Layout['band']['lines']): Layout {
  return { ...DEFAULT_LAYOUT, band: { ...DEFAULT_LAYOUT.band, lines } }
}

test('Right walks the chips of a line and goes on to the next line', () => {
  expect(stepStop(DEFAULT_LAYOUT, { chip: null, line: 0 }, 1)).toEqual({ chip: 'context_tokens', line: 0 })
  expect(stepStop(DEFAULT_LAYOUT, { chip: 'session_time', line: 0 }, 1)).toEqual({ chip: null, line: 1 })
  expect(stepStop(DEFAULT_LAYOUT, { chip: null, line: 0 }, -1)).toEqual({ chip: null, line: 0 })
  expect(stepStop(DEFAULT_LAYOUT, { chip: 'description', line: 4 }, 1)).toEqual({ chip: 'description', line: 4 })
})

test('Right stops on a hidden chip', () => {
  const layout = withBandLines([{ ...FIRST, hidden: ['cache'] }, SECOND, THIRD])

  expect(stepStop(layout, { chip: 'context_tokens', line: 0 }, 1)).toEqual({ chip: 'cache', line: 0 })
})

test('a step from a chip that left its line starts at the line', () => {
  const layout = withBandLines([{ ...FIRST, chips: ['context_tokens', 'cache', 'cache_age', 'effort'] }, SECOND, THIRD])

  expect(stepStop(layout, { chip: 'model', line: 0 }, 1)).toEqual({ chip: 'context_tokens', line: 0 })
})

test('Down selects the line below', () => {
  expect(stepLine(CACHE, 1)).toEqual({ chip: null, line: 1 })
  expect(stepLine({ chip: null, line: 4 }, 1)).toEqual({ chip: null, line: 4 })
})

test('a chip moves one place later', () => {
  const { layout } = moveSelected(DEFAULT_LAYOUT, CACHE, 1)

  expect(layout.band.lines[0].chips).toEqual([
    'context_tokens', 'cache_age', 'cache', 'model', 'effort', 'session_time',
  ])
})

test('a chip at the end of a band line goes on to the next line and leaves first there', () => {
  const { layout, selection } = moveSelected(DEFAULT_LAYOUT, { chip: 'session_time', line: 0 }, 1)

  expect(layout.band.lines[1].chips).toEqual([
    'session_time', 'cwd', 'branch', 'git_files', 'git_stash', 'git_sync', 'git_state', 'git_worktree', 'subfolder',
    'git_commit', 'git_lines',
  ])
  expect(layout.band.lines[1].drop).toEqual([
    'session_time', 'subfolder', 'git_commit', 'git_lines', 'git_worktree', 'git_stash', 'git_sync', 'git_state',
    'git_files',
  ])
  expect(layout.band.lines[0].chips).toEqual(['context_tokens', 'cache', 'cache_age', 'model', 'effort'])
  expect(layout.band.lines[0].drop).toEqual(['cache', 'cache_age', 'effort'])
  expect(selection).toEqual({ chip: 'session_time', line: 1 })
})

test('a chip at the start of a band line goes to the end of the line above', () => {
  const { layout, selection } = moveSelected(DEFAULT_LAYOUT, { chip: 'cwd', line: 1 }, -1)

  expect(layout.band.lines[0].chips).toEqual([
    'context_tokens', 'cache', 'cache_age', 'model', 'effort', 'session_time', 'cwd',
  ])
  expect(layout.band.lines[0].drop).toEqual(['session_time', 'cache', 'cache_age', 'effort'])
  expect(selection).toEqual({ chip: 'cwd', line: 0 })
})

test('a pinned chip stays pinned on its new line', () => {
  const { layout } = moveToBandLine(DEFAULT_LAYOUT, { chip: 'model', line: 0 }, 1)

  expect(layout.band.lines[1].chips).toEqual([
    'cwd', 'branch', 'git_files', 'git_stash', 'git_sync', 'git_state', 'git_worktree', 'subfolder', 'git_commit',
    'git_lines', 'model',
  ])
  expect(layout.band.lines[1].drop).toEqual([
    'subfolder', 'git_commit', 'git_lines', 'git_worktree', 'git_stash', 'git_sync', 'git_state', 'git_files',
  ])
})

test('a hidden chip stays hidden on its new line', () => {
  const moved = moveSelected(DEFAULT_LAYOUT, { chip: 'session_time', line: 0 }, 1).layout

  expect(moved.band.lines[1].hidden).toEqual(['subfolder', 'git_commit', 'git_lines', 'session_time'])
  expect(moved.band.lines[0].hidden).toEqual([])
  expect(moveToBandLine(DEFAULT_LAYOUT, { chip: 'model', line: 0 }, 1).layout.band.lines[1].hidden)
    .toEqual(['subfolder', 'git_commit', 'git_lines'])
})

test('the line that a chip enters keeps its glyph', () => {
  const { layout } = moveSelected(DEFAULT_LAYOUT, { chip: 'git_lines', line: 1 }, 1)

  expect(layout.band.lines[2].chips[0]).toBe('git_lines')
  expect(layout.band.lines[2].glyph).toBe('⌁')
})

test('a row chip does not move onto a band line', () => {
  expect(moveSelected(DEFAULT_LAYOUT, { chip: 'name', line: 3 }, -1).layout).toEqual(DEFAULT_LAYOUT)
})

test('a band line moves down and takes the selection along', () => {
  const { layout, selection } = moveSelected(DEFAULT_LAYOUT, { chip: null, line: 0 }, 1)

  expect(layout.band.lines).toEqual([SECOND, FIRST, THIRD])
  expect(selection).toEqual({ chip: null, line: 1 })
  expect(moveToBandLine(DEFAULT_LAYOUT, { chip: null, line: 0 }, 1).layout.band.lines).toEqual([SECOND, FIRST, THIRD])
  expect(moveSelected(DEFAULT_LAYOUT, { chip: null, line: 2 }, 1).layout).toEqual(DEFAULT_LAYOUT)
})

test('the two drop keys move a chip to the ends of the order and no further', () => {
  const step = (layout: Layout, by: -1 | 1) => stepDrop(layout, { chip: 'cache_age', line: 0 }, by).layout
  const earliest = step(step(step(DEFAULT_LAYOUT, -1), -1), -1)

  expect(earliest.band.lines[0].drop).toEqual(['cache_age', 'session_time', 'cache', 'effort'])
  expect(step(step(step(step(earliest, 1), 1), 1), 1).band.lines[0].drop)
    .toEqual(['session_time', 'cache', 'effort', 'cache_age'])
})

test('a drop key on a pinned chip changes nothing', () => {
  expect(stepDrop(DEFAULT_LAYOUT, { chip: 'model', line: 0 }, 1).layout).toEqual(DEFAULT_LAYOUT)
})

test('the pin comes off as the last to leave', () => {
  const pinned = switchPin(DEFAULT_LAYOUT, CACHE).layout

  expect(pinned.band.lines[0].drop).toEqual(['session_time', 'cache_age', 'effort'])
  expect(switchPin(pinned, CACHE).layout.band.lines[0].drop).toEqual(['session_time', 'cache_age', 'effort', 'cache'])
})

test('hide and show', () => {
  const hidden = switchHidden(DEFAULT_LAYOUT, CACHE).layout

  expect(hidden.band.lines[0].hidden).toEqual(['session_time', 'cache'])
  expect(switchHidden(hidden, CACHE).layout.band.lines[0].hidden).toEqual(['session_time'])
})

test('a move of a chip that left its line moves no chip', () => {
  const layout = withBandLines([
    { ...FIRST, chips: ['context_tokens', 'cache', 'cache_age', 'effort'] },
    { ...SECOND, chips: ['cwd', 'branch', 'git_files', 'git_stash', 'git_sync', 'git_state', 'git_worktree', 'model'] },
    THIRD,
  ])

  expect(moveSelected(layout, { chip: 'model', line: 0 }, 1)).toEqual({ layout, selection: { chip: null, line: 0 } })
})

test('a place of a name that left its line moves no chip', () => {
  const layout = withBandLines([
    { ...FIRST, chips: ['context_tokens', 'cache', 'cache_age', 'effort'] },
    { ...SECOND, chips: [...SECOND.chips, 'model'] },
    THIRD,
  ])

  expect(placeChip(layout, { chip: 'model', line: 0 }, 0, 'cache'))
    .toEqual({ layout, selection: { chip: null, line: 0 } })
  expect(placeChip(DEFAULT_LAYOUT, CACHE, 0, 'cwd').layout.band.lines[0].chips).toEqual([
    'context_tokens', 'cache_age', 'model', 'effort', 'session_time', 'cache',
  ])
})

test('the glyph of a chip goes to the map of its pool', () => {
  const { layout } = setGlyph(DEFAULT_LAYOUT, { chip: 'status', line: 3 }, '•')

  expect(layout.rows.glyphs).toEqual({ branch: '⎇', cwd: '⌂', status: '•' })
  expect(layout.band.glyphs).toEqual({
    branch: '⎇', context_tokens: '⌸', cwd: '⌂', git_lines: 'Δ', subfolder: '⌂',
  })
})

test('an emptied glyph stays in the map', () => {
  const { layout } = setGlyph(DEFAULT_LAYOUT, { chip: 'context_tokens', line: 0 }, '')

  expect(toLayout(layout).band.glyphs['context_tokens']).toBe('')
})

test('an edit leaves the layout that it was handed as it was', () => {
  moveSelected(DEFAULT_LAYOUT, { chip: 'session_time', line: 0 }, 1)

  expect(DEFAULT_LAYOUT.band.lines[0].chips).toEqual([
    'context_tokens', 'cache', 'cache_age', 'model', 'effort', 'session_time',
  ])
  expect(DEFAULT_LAYOUT.band.lines[1].chips).toEqual([
    'cwd', 'branch', 'git_files', 'git_stash', 'git_sync', 'git_state', 'git_worktree', 'subfolder', 'git_commit',
    'git_lines',
  ])
})
