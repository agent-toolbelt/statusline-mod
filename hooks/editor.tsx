import type { CommandRunResult, EngineInterface, MatchedHook, PaneOpenArgs, UiKeyResult } from 'claude-code'

import type { Layout } from '../types/index.d.ts'
import type { Edit, Selection } from './edits.ts'
import { glyphOf, heldSelection, lineOf, setGlyph, stepWidth } from './edits.ts'
import { LAYOUT_KEY, toLayout } from './layout.ts'
import type { Options } from './options.ts'
import { HEX, SEPARATOR } from './palette.ts'
import type { PictureLine } from './picture.ts'
import { buildPicture } from './picture.ts'
import { readEditor, readLayout, updateEditor, writeLayout } from './state.ts'

type KeyHook = MatchedHook<'ui.key', { readonly component: 'Pane' }>
type PaneHook = MatchedHook<'ui.render', { readonly component: 'Pane' }>

export const EDITOR_PANE: PaneOpenArgs = { closeOnEscape: true, focus: true, id: 'chips', title: 'Chips' }

const BAR = { backgroundColor: 'claude', color: 'inverseText' } as const
const DIM = { dimColor: true } as const

export async function openEditor($: EngineInterface): Promise<CommandRunResult> {
  const opened = await $.ui.open(EDITOR_PANE)

  return { text: opened.isPlaced ? 'The chip editor opened.' : `No surface shows the chip editor: ${opened.reason}` }
}

function names(list: readonly string[]): string {
  return list.length === 0 ? 'none' : list.join(', ')
}

function stopName(picture: readonly PictureLine[], selection: Selection): string {
  const heading = picture[selection.line]?.heading
  if (heading === undefined) {
    throw new RangeError(`The picture has no line ${selection.line}`)
  }
  return selection.chip === null ? heading : `${selection.chip} on ${heading}`
}

// The bar is a color, which the client leaves out under NO_COLOR, so this line names the selected stop in words.
function stopLine(layout: Layout, picture: readonly PictureLine[], selection: Selection): string {
  const line = lineOf(layout, selection.line)
  const stays = line.chips.filter(chip => !line.drop.includes(chip))

  return `Selected: ${stopName(picture, selection)}. Drops first to last: ${names(line.drop)}. Stays: ${names(stays)}.`
}

function widthLine(width: number, hasUsageLine: boolean): string {
  const note = hasUsageLine ? '' : ' The option usage_line switches the usage chips off.'

  return `Sample width: ${width} cells.${note}`
}

// The client keeps the text of an `Input` under its key, so a field under one key would open with the text of the edit
// before.
function fieldKey(opens: number): string {
  return `glyph:${opens}`
}

// The edit starts from the stored layout, because the state can be a tick behind an edit of another session, which an
// edit from the state would write over. The state takes the edit behind the store, so a write that the store refuses
// leaves the band and the picture as the store holds them.
async function runEdit($: EngineInterface, edit: (layout: Layout, selection: Selection) => Edit): Promise<void> {
  const [stored, editor] = await Promise.all([$.store.get(LAYOUT_KEY), readEditor($)])
  const next = edit(toLayout(stored), { chip: editor.chip, line: editor.line })
  const layout = toLayout(next.layout)
  await $.store.set(LAYOUT_KEY, layout)
  await writeLayout($, layout)
  await updateEditor($, state => ({ ...state, chip: next.selection.chip, line: next.selection.line }))
}

async function openField($: EngineInterface): Promise<void> {
  const { fieldOpens } = await updateEditor($, state => ({
    ...state,
    fieldOpens: state.fieldOpens + 1,
    isFieldOpen: true,
  }))
  // The client waits for the drawing that brings the field.
  await $.ui.focus({ key: fieldKey(fieldOpens), requestId: EDITOR_PANE.id })
}

export async function closeField($: EngineInterface): Promise<void> {
  await updateEditor($, state => ({ ...state, isFieldOpen: false }))
}

// A write that the store refuses rejects ahead of the close, so the field stays open with the person's text.
async function submitGlyph($: EngineInterface, text: string): Promise<void> {
  await runEdit($, (layout, selection) => setGlyph(layout, selection, text))
  await closeField($)
}

// Esc in an open field closes the field and leaves the pane open. With the field closed, Esc goes on to the client,
// whose `closeOnEscape` closes the pane. The client waits 50 ms for the answer, so the field closes behind it.
export async function keyInEditor(
  $: EngineInterface, e: Parameters<KeyHook>[1], next: Parameters<KeyHook>[2],
): Promise<UiKeyResult> {
  const { isFieldOpen } = await readEditor($)
  if (!isFieldOpen) {
    return next(e)
  }
  void closeField($).catch(() => undefined)

  return {}
}

export async function renderEditor($: EngineInterface, e: Parameters<PaneHook>[1], options: Options) {
  const [layout, editor] = await Promise.all([readLayout($), readEditor($)])
  const selection = heldSelection(layout, editor)
  const picture = buildPicture(layout, editor.width, options.hasUsageLine)
  const { isFocused } = e.props
  const narrower = stepWidth(editor.width, -1)
  const wider = stepWidth(editor.width, 1)
  const { Box, Button, Input, Text } = $.ui.resolve(e)

  return (
    <Box flexDirection="column" gap={1}>
      {picture.map((line, index) => {
        const isLineSelected = selection.line === index

        return (
          <Box key={`line:${index}`}>
            <Text>
              <Text {...(isLineSelected && selection.chip === null ? BAR : {})}>{line.heading}</Text>
              {' '}
              {line.glyph !== '' && <Text color={HEX.comment}>{`${line.glyph} `}</Text>}
              {line.chips.flatMap((chip, at) => {
                const isSelected = isLineSelected && selection.chip === chip.name
                const text = chip.spans.map(part => part.text).join('')
                const separator = at === 0 ? [] : [<Text color={HEX.comment}>{SEPARATOR.text}</Text>]
                if (chip.mark === 'hidden') {
                  return [...separator, <Text {...(isSelected ? BAR : DIM)} strikethrough>{text}</Text>]
                }
                if (chip.mark === 'left' || chip.mark === 'off') {
                  return [...separator, <Text {...(isSelected ? BAR : DIM)}>{text}</Text>]
                }
                const parts = chip.spans.map(part => {
                  const color = part.color === null || isSelected ? {} : { color: HEX[part.color] }
                  const weight = part.isBold ? { weight: 'bold' as const } : {}

                  return <Text {...color} {...weight}>{part.text}</Text>
                })

                return [...separator, <Text {...(isSelected ? BAR : {})}>{parts}</Text>]
              })}
            </Text>
          </Box>
        )
      })}
      <Text dimColor>{stopLine(layout, picture, selection)}</Text>
      <Text dimColor>{widthLine(editor.width, options.hasUsageLine)}</Text>
      {e.surface !== 'terminal' && <Text dimColor>The arrows select on the terminal.</Text>}
      {!isFocused && <Text dimColor>/chips gives the editor the keys.</Text>}
      {editor.isFieldOpen ? (
        <Input
          key={fieldKey(editor.fieldOpens)}
          label={`Glyph of ${stopName(picture, selection)}`}
          value={glyphOf(layout, selection)}
          onSubmit={text => submitGlyph($, text)}
        />
      ) : (
        <Box gap={2}>
          <Button
            dimColor={!isFocused}
            hotkey="g"
            key="g"
            label="glyph"
            plain
            onPress={() => openField($)}
          />
          <Button
            dimColor={!isFocused || narrower === editor.width}
            hotkey="n"
            key="n"
            label="narrower"
            plain
            onPress={() => updateEditor($, state => ({ ...state, width: stepWidth(state.width, -1) }))}
          />
          <Button
            dimColor={!isFocused || wider === editor.width}
            hotkey="w"
            key="w"
            label="wider"
            plain
            onPress={() => updateEditor($, state => ({ ...state, width: stepWidth(state.width, 1) }))}
          />
          <Text dimColor>Esc closes the pane.</Text>
        </Box>
      )}
    </Box>
  )
}
