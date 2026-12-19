import { expect, test } from 'claude-code/testing'
import type { FoundElement } from 'claude-code/testing'

import type { Layout } from '../types/index.d.ts'
import { DEFAULT_LAYOUT, LAYOUT_KEY } from './layout.ts'
import { bandLayout, fakeHost, mountEditor, runChips, startSession } from './testing.ts'

type Editor = Awaited<ReturnType<typeof mountEditor>>

// A chip that the pane does not draw fails the test, so a check for a style that a chip lacks cannot pass on it.
async function chip(ui: Editor, text: RegExp): Promise<FoundElement> {
  const found = await ui.find({ type: 'Text', text })
  if (found === undefined) {
    throw new Error(`The pane draws no chip ${String(text)}`)
  }
  return found
}

async function lineText(ui: Editor, index: number): Promise<string | undefined> {
  return (await ui.find({ type: 'Box', key: `line:${index}` }))?.text
}

async function narrow(ui: Editor, presses: number): Promise<void> {
  for (let press = 0; press < presses; press += 1) {
    await ui.press({ key: 'n' })
  }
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

test('the picture shows a chip that the session has no fact for', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  const ui = await mountEditor($)

  expect(await lineText(ui, 1)).toContain('stash:1')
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

test('the pane draws on each surface', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await mountEditor($, surface)

    expect((await ui.find({ type: 'Text', text: /^Fable 5\.2$/ }))?.text, surface).toBe('Fable 5.2')
    await ui.unmount()
  }
})
