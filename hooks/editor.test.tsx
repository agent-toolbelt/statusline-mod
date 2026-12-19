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
async function lineText(ui: Editor, index: number): Promise<string | undefined> {
  const rows = childrenOf(await ui.drawn({ in: 'picture' })).map(textOf)

  return rows.join('\n').split('\n \n')[index]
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

// The terminal and the desktop app draw the picture in the surface module.
const PICTURE_SCOPES = { desktop: { in: 'picture' }, mobile: {}, terminal: { in: 'picture' }, vscode: {} } as const

test('the pane draws on each surface', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await mountEditor($, surface)
    const found = await ui.find({ type: 'Text', text: /^Fable 5\.2$/, ...PICTURE_SCOPES[surface] })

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
