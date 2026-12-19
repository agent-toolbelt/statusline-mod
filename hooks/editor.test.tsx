import type { RenderNode } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import type { FoundElement } from 'claude-code/testing'

import type { Layout } from '../types/index.d.ts'
import { DEFAULT_LAYOUT, LAYOUT_KEY, toLayout } from './layout.ts'
import {
  bandChips, bandLayout, bandRows, CHECKOUT, fakeHost, mountEditor, runChips, startSession, TOKENS,
} from './testing.ts'

type Editor = Awaited<ReturnType<typeof mountEditor>>

// A chip that the pane does not draw fails the test, so a check for a style that a chip lacks cannot pass on it.
async function chip(ui: Editor, text: RegExp): Promise<FoundElement> {
  const found = await ui.find({ type: 'Text', text, in: 'picture' })
  if (found === undefined) {
    throw new Error(`The pane draws no chip ${String(text)}`)
  }
  return found
}

function childrenOf(node: RenderNode): RenderNode[] {
  return typeof node !== 'string' && 'children' in node ? (node.children ?? []) : []
}

function textOf(node: RenderNode): string {
  return typeof node === 'string' ? node : childrenOf(node).map(textOf).join('')
}

// The module draws one `Text` per row in its root `Box`, and a row of one space between two lines.
async function rowTexts(ui: Editor): Promise<string[]> {
  return childrenOf(await ui.drawn({ in: 'picture' })).map(textOf)
}

async function lineText(ui: Editor, index: number): Promise<string | undefined> {
  return (await rowTexts(ui)).join('\n').split('\n \n')[index]
}

async function narrow(ui: Editor, presses: number): Promise<void> {
  for (let press = 0; press < presses; press += 1) {
    await ui.press({ key: 'n' })
  }
}

// A pane that draws no field fails the test, so a check that the field's key changed cannot pass on a missing field.
async function field(ui: Editor): Promise<{ key: string; value: unknown }> {
  const found = await ui.find({ type: 'Input' })
  if (found?.key === undefined) {
    throw new Error('The pane draws no text field')
  }
  return { key: found.key, value: found.props['value'] }
}

async function submit(ui: Editor, text: string): Promise<void> {
  await ui.input({ key: (await field(ui)).key, text })
}

type Point = { x: number; y: number }

// The kit lays a `Client` out at 0 by 0 until a resize, where the client lays the region out as wide as what the
// module draws.
async function layOut(ui: Editor): Promise<string[]> {
  const rows = await rowTexts(ui)
  await ui.resize({ columns: Math.max(...rows.map(row => row.length)), in: 'picture', rows: rows.length })

  return rows
}

// The first or the last cell of a text in the rows of the picture, where each character of a row takes one cell.
function cellOf(rows: readonly string[], text: string, end: 'first' | 'last' = 'first'): Point {
  const y = rows.findIndex(row => row.includes(text))
  const x = rows[y]?.indexOf(text)
  if (x === undefined) {
    throw new Error(`The picture draws no ${text}`)
  }
  return { x: end === 'first' ? x : x + text.length - 1, y }
}

// Both events start before either is awaited, so they reach the module inside one frame, as a quick click does.
async function click(ui: Editor, at: Point): Promise<void> {
  const down = ui.pointer({ button: 'left', in: 'picture', type: 'down', ...at })
  const up = ui.pointer({ button: 'left', in: 'picture', type: 'up', ...at })
  await Promise.all([down, up])
}

async function drag(ui: Editor, from: Point, to: Point): Promise<void> {
  await ui.pointer({ button: 'left', in: 'picture', type: 'down', ...from })
  await ui.pointer({ button: 'left', in: 'picture', type: 'move', ...to })
  await ui.pointer({ button: 'left', in: 'picture', type: 'up', ...to })
}

test('/chips opens the pane with the keyboard and with Esc as its close', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  await runChips($)

  expect(host.opens).toEqual([{ closeOnEscape: true, focus: true, id: 'chips' }])
})

test('/chips runs while a turn runs', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)

  expect(host.commands).toEqual([{ immediate: true, name: 'chips' }])
})

test('/chips says when no surface shows the pane', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  host.placement = { isPlaced: false, reason: 'no-surface' }

  expect((await runChips($)).text).toContain('no-surface')
})

test('a hidden chip keeps its place, dim and struck out', async ($, on) => {
  const host = fakeHost(on)
  host.store.set(LAYOUT_KEY, bandLayout([{ hidden: ['model'] }]))
  await startSession($, host)
  const ui = await mountEditor($)

  expect(await lineText(ui, 0)).toContain('cache_age:3m12s │ Fable 5.2 │ high')
  expect((await chip(ui, /^Fable 5\.2$/)).props).toMatchObject({ dimColor: true, strikethrough: true })
})

test('a chip that has left at the sample width is dim', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  const ui = await mountEditor($)
  await narrow(ui, 4)

  expect((await chip(ui, /^cache:97%$/)).props['dimColor']).toBeUndefined()

  await narrow(ui, 1)

  expect((await chip(ui, /^cache:97%$/)).props['dimColor']).toBe(true)
  expect((await chip(ui, /^cache_age:3m12s$/)).props['dimColor']).toBeUndefined()
})

test('the sample width stops at 40 cells', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  const ui = await mountEditor($)
  await narrow(ui, 7)

  expect((await chip(ui, /^high$/)).props['dimColor']).toBeUndefined()
})

test('the row\'s picture cuts the activity as the row does', async ($, on) => {
  const host = fakeHost(on)
  const { subagent } = DEFAULT_LAYOUT.rows
  const layout: Layout = {
    ...DEFAULT_LAYOUT,
    rows: { ...DEFAULT_LAYOUT.rows, subagent: { ...subagent, hidden: ['context_tokens'] } },
  }
  host.store.set(LAYOUT_KEY, layout)
  await startSession($, host)
  const ui = await mountEditor($)
  await narrow(ui, 3)

  expect(await lineText(ui, 3)).toContain('Read fil…')
  expect((await chip(ui, /^Read fil…$/)).props['dimColor']).toBeUndefined()
})

test('the usage chips are dim while the usage line is off', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  const ui = await mountEditor($)

  expect((await chip(ui, /^Max 20x$/)).props['dimColor']).toBe(true)
})

const USAGE_LINE = { options: { usage_line: true } }

test('the usage chips draw as the band would with the usage line on', USAGE_LINE, async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  const ui = await mountEditor($)

  expect((await chip(ui, /^Max 20x$/)).props['dimColor']).toBeUndefined()
})

test('a chip with no sample draws as its name', async ($, on) => {
  const host = fakeHost(on)
  const [first] = DEFAULT_LAYOUT.band.lines
  host.store.set(LAYOUT_KEY, bandLayout([{ chips: [...first.chips, 'no_such_chip'] }]))
  await startSession($, host)
  const ui = await mountEditor($)

  expect(await lineText(ui, 0)).toContain('no_such_chip')
})

// The terminal and the desktop app draw the picture in the surface module, VS Code and the mobile app as buttons.
const CHIP_QUERIES = {
  desktop: { in: 'picture', type: 'Text' },
  mobile: { type: 'Button' },
  terminal: { in: 'picture', type: 'Text' },
  vscode: { type: 'Button' },
} as const

test('the pane draws on each surface', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await mountEditor($, surface)
    const found = await ui.find({ text: /^Fable 5\.2$/, ...CHIP_QUERIES[surface] })

    expect(found?.text, surface).toBe('Fable 5.2')
    await ui.unmount()
  }
})

test('the box of a line is as tall as the rows of its line', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  const ui = await mountEditor($, 'terminal', { bodyColumns: 60 })

  expect((await lineText(ui, 0))?.split('\n')).toHaveLength(2)
  expect((await ui.find({ type: 'Box', key: 'line:0' }))?.props['height']).toBe(2)
})

test('the text of the field becomes the glyph of the selected line, and the band draws it at once', async ($, on) => {
  const host = fakeHost(on, { usage: TOKENS })
  await startSession($, host)
  const ui = await mountEditor($)
  await ui.press({ key: 'g' })
  await submit(ui, '»')

  expect((await bandChips($))[0]).toBe('» ⌸ 412K/1M (41%)')
  expect(await ui.find({ type: 'Input' })).toBeUndefined()
})

test('the field holds the present glyph', async ($, on) => {
  const host = fakeHost(on)
  host.store.set(LAYOUT_KEY, bandLayout([{ glyph: '»' }]))
  await startSession($, host)
  const ui = await mountEditor($)
  await ui.press({ key: 'g' })

  expect((await field(ui)).value).toBe('»')
})

test('the field of a selected chip holds the glyph of the chip', async ($, on) => {
  const host = fakeHost(on)
  // The kit raises no `ui.key`, so the editor state starts with the selection that Right leaves on the first line, and
  // each read after the mod's first write gets the state as the mod wrote it.
  const selected = { chip: 'context_tokens', fieldOpens: 0, isFieldOpen: false, line: 0, width: 160 }
  on('state.get', { plugin: 'statusline-mod', key: 'editor' }, async (_, e, next) => {
    const read = await next(e)

    return read.value?.value === undefined ? { value: { value: selected, version: 0 } } : read
  })
  await startSession($, host)
  const ui = await mountEditor($)
  await ui.press({ key: 'g' })

  expect((await field(ui)).value).toBe('⌸')
})

test('each open of the field draws a new field', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  const ui = await mountEditor($)
  await ui.press({ key: 'g' })
  const first = (await field(ui)).key
  await submit(ui, '»')
  await ui.press({ key: 'g' })

  expect((await field(ui)).key).not.toBe(first)
})

test('an edit keeps what another session stored', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  host.store.set(LAYOUT_KEY, bandLayout([{ hidden: ['effort'] }]))
  const ui = await mountEditor($)
  await ui.press({ key: 'g' })
  await submit(ui, '»')

  expect(toLayout(host.store.get(LAYOUT_KEY)).band.lines[0]).toMatchObject({ glyph: '»', hidden: ['effort'] })
})

test('a write that the store refuses leaves the band as it was', async ($, on) => {
  const host = fakeHost(on, { usage: TOKENS })
  await startSession($, host)
  const ui = await mountEditor($)
  await ui.press({ key: 'g' })
  const { key } = await field(ui)
  host.refusedStoreWrites = 1

  await expect(ui.input({ key, text: '»' })).rejects.toThrow('store.set')
  expect((await bandChips($))[0]).toBe('⌸ 412K/1M (41%)')
})

test('the keys are drawn at each selection', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  const ui = await mountEditor($)
  const hotkeys = (await ui.findAll({ type: 'Button' })).map(button => button.props['hotkey'])

  expect(hotkeys.sort()).toEqual(['e', 'g', 'h', 'j', 'k', 'l', 'n', 'p', 'w'])
})

// The branch is no link, so the terminal and the desktop draw the same texts.
const NO_LINKS = { options: { links: false } }

// The place line of `CHECKOUT` above the session line of `TOKENS`.
const PLACE_FIRST = [['⎇ app/feat/x'], ['⌸ 412K/1M (41%)', 'Fable 5.2']]

test('two keys in a row act in their order', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  const ui = await mountEditor($)
  const first = ui.press({ key: 'j' })
  await ui.press({ key: 'j' })
  await first

  expect(toLayout(host.store.get(LAYOUT_KEY)).band.lines[2]).toEqual(DEFAULT_LAYOUT.band.lines[0])
})

test('an edit during a tick\'s read stays on screen', NO_LINKS, async ($, on) => {
  const host = fakeHost(on, { ...CHECKOUT, usage: TOKENS })
  await startSession($, host)
  const ui = await mountEditor($)
  host.heldLayoutReadMs = 1000
  await host.clock.advance(10000)
  const press = ui.press({ key: 'j' })
  await host.clock.settle()
  await host.clock.advance(1000)
  await press

  expect(await bandRows($)).toEqual(PLACE_FIRST)
})

test('a click on either end of a chip selects the chip', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  const ui = await mountEditor($)
  await click(ui, cellOf(await layOut(ui), 'cache:97%', 'last'))
  await ui.press({ key: 'h' })
  await click(ui, cellOf(await layOut(ui), 'Fable 5.2'))
  await ui.press({ key: 'h' })

  expect(toLayout(host.store.get(LAYOUT_KEY)).band.lines[0].hidden).toEqual(['session_time', 'cache', 'model'])
})

test('a click on a heading selects the line', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  const ui = await mountEditor($)
  await click(ui, cellOf(await layOut(ui), 'Line 2'))
  await ui.press({ key: 'j' })
  const [first, second, third] = DEFAULT_LAYOUT.band.lines

  expect(toLayout(host.store.get(LAYOUT_KEY)).band.lines).toEqual([first, third, second])
})

test('a drag lands in front of the chip that it is released on', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  const ui = await mountEditor($)
  const before = await layOut(ui)
  await drag(ui, cellOf(before, 'high'), cellOf(before, 'cache:97%'))

  expect(toLayout(host.store.get(LAYOUT_KEY)).band.lines[0].chips).toEqual([
    'context_tokens', 'effort', 'cache', 'cache_age', 'model', 'session_time',
  ])

  const after = await layOut(ui)
  await drag(ui, cellOf(after, 'cache:97%'), cellOf(after, 'Fable 5.2'))

  expect(toLayout(host.store.get(LAYOUT_KEY)).band.lines[0].chips).toEqual([
    'context_tokens', 'effort', 'cache_age', 'cache', 'model', 'session_time',
  ])
})

test('a drag onto a heading puts the chip at the end of that line', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  const ui = await mountEditor($)
  const rows = await layOut(ui)
  await drag(ui, cellOf(rows, 'Fable 5.2'), cellOf(rows, 'Line 2'))
  const [first, second] = toLayout(host.store.get(LAYOUT_KEY)).band.lines
  const { chips, drop } = DEFAULT_LAYOUT.band.lines[1]

  expect(first.chips).toEqual(['context_tokens', 'cache', 'cache_age', 'effort', 'session_time'])
  expect(second).toMatchObject({ chips: [...chips, 'model'], drop })
})

test('a chip of the status line does not land on a row', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  const ui = await mountEditor($)
  const rows = await layOut(ui)
  await drag(ui, cellOf(rows, 'high'), cellOf(rows, 'Explore'))

  expect(host.store.has(LAYOUT_KEY)).toBe(false)
})

test('a drag of a heading puts the line in the place of another line', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  const ui = await mountEditor($)
  const rows = await layOut(ui)
  await drag(ui, cellOf(rows, 'Line 1'), cellOf(rows, 'Line 3'))
  const [first, second, third] = DEFAULT_LAYOUT.band.lines

  expect(toLayout(host.store.get(LAYOUT_KEY)).band.lines).toEqual([second, third, first])
})

test('a release outside the picture changes nothing', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  // The first line takes two rows, so `cache:97%` stands on the row above the window and `high` on the first row in it.
  const ui = await mountEditor($, 'terminal', { bodyColumns: 60, scroll: { bodyRows: 40, offset: 1 } })
  const rows = await layOut(ui)
  const high = cellOf(rows, 'high')
  await drag(ui, high, { x: high.x, y: rows.length - 1 + 10 })
  await drag(ui, high, { x: -1, y: high.y })
  await drag(ui, high, cellOf(rows, 'cache:97%'))

  expect(host.store.has(LAYOUT_KEY)).toBe(false)
  expect((await chip(ui, /^Fable 5\.2$/)).text).toBe('Fable 5.2')

  await ui.press({ key: 'h' })

  expect(toLayout(host.store.get(LAYOUT_KEY)).band.lines[0].hidden).toEqual(['session_time', 'effort'])
})

test('a release moves the chip on the last row of the window and not below it', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  // The first line and the space below it take three rows, so `Line 2` stands on the last row of the window and
  // `sync:+1/-2` on the first row below it.
  const ui = await mountEditor($, 'terminal', { bodyColumns: 60, scroll: { bodyRows: 4, offset: 0 } })
  const rows = await layOut(ui)
  await drag(ui, cellOf(rows, 'high'), cellOf(rows, 'sync:+1/-2'))

  expect(host.store.has(LAYOUT_KEY)).toBe(false)

  await drag(ui, cellOf(rows, 'high'), cellOf(rows, 'Line 2'))

  expect(toLayout(host.store.get(LAYOUT_KEY)).band.lines[1].chips).toEqual([
    'cwd', 'branch', 'git_files', 'git_stash', 'git_sync', 'git_state', 'git_worktree', 'subfolder', 'git_commit',
    'git_lines', 'effort',
  ])
})

const KEYS_OPEN = { closeOnEscape: true, focus: true, id: 'chips' }

test('a click gives the pane the keys where it drew without them', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  const withoutKeys = await mountEditor($, 'terminal', { isFocused: false })
  await click(withoutKeys, cellOf(await layOut(withoutKeys), 'Fable 5.2'))

  expect(host.opens).toEqual([KEYS_OPEN])

  await withoutKeys.unmount()
  const ui = await mountEditor($)
  await click(ui, cellOf(await layOut(ui), 'Fable 5.2'))

  expect(host.opens).toEqual([KEYS_OPEN])
})

test('a press of a key gives the pane the keys where it drew without them', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  const ui = await mountEditor($, 'terminal', { isFocused: false })
  await ui.press({ key: 'n' })

  expect(host.opens).toEqual([KEYS_OPEN])
})

test('a click with the field open closes the field and sets no glyph', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  const ui = await mountEditor($)
  await ui.press({ key: 'g' })
  await click(ui, cellOf(await layOut(ui), 'Fable 5.2'))

  expect(await ui.find({ type: 'Input' })).toBeUndefined()
  expect(host.store.has(LAYOUT_KEY)).toBe(false)
})

test('a press on the button of a chip selects it', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  const ui = await mountEditor($, 'mobile')
  await ui.press({ key: 'stop:0:model' })
  await ui.press({ key: 'h' })

  expect(toLayout(host.store.get(LAYOUT_KEY)).band.lines[0].hidden).toEqual(['session_time', 'model'])
})
