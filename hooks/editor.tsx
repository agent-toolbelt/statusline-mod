import type { CommandRunResult, EngineInterface, MatchedHook, PaneOpenArgs } from 'claude-code'

import type { Layout } from '../types/index.d.ts'
import type { Selection } from './edits.ts'
import { heldSelection, lineOf, stepWidth } from './edits.ts'
import type { Options } from './options.ts'
import { HEX, SEPARATOR } from './palette.ts'
import type { PictureLine } from './picture.ts'
import { buildPicture } from './picture.ts'
import { readEditor, readLayout, updateEditor } from './state.ts'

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

// The bar is a color, which the client leaves out under NO_COLOR, so this line names the selected stop in words.
function stopLine(layout: Layout, picture: readonly PictureLine[], selection: Selection): string {
  const line = lineOf(layout, selection.line)
  const heading = picture[selection.line]?.heading
  if (heading === undefined) {
    throw new RangeError(`The picture has no line ${selection.line}`)
  }
  const stop = selection.chip === null ? heading : `${selection.chip} on ${heading}`
  const stays = line.chips.filter(chip => !line.drop.includes(chip))

  return `Selected: ${stop}. Drops first to last: ${names(line.drop)}. Stays: ${names(stays)}.`
}

function widthLine(width: number, hasUsageLine: boolean): string {
  const note = hasUsageLine ? '' : ' The option usage_line switches the usage chips off.'

  return `Sample width: ${width} cells.${note}`
}

export async function renderEditor($: EngineInterface, e: Parameters<PaneHook>[1], options: Options) {
  const [layout, editor] = await Promise.all([readLayout($), readEditor($)])
  const selection = heldSelection(layout, editor)
  const picture = buildPicture(layout, editor.width, options.hasUsageLine)
  const { isFocused } = e.props
  const narrower = stepWidth(editor.width, -1)
  const wider = stepWidth(editor.width, 1)
  const { Box, Button, Text } = $.ui.resolve(e)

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
      <Box gap={2}>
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
    </Box>
  )
}
