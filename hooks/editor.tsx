import type {
  CommandRunResult, EngineInterface, MatchedHook, PaneOpenArgs, UiKeyResult, UiMessageResult,
} from 'claude-code'

import type { Layout } from '../types/index.d.ts'
import type { Edit, Selection } from './edits.ts'
import {
  glyphOf, heldSelection, lineOf, moveSelected, moveToBandLine, placeBandLine, placeChip, setGlyph, stepDrop, stepLine,
  stepStop, stepWidth, switchHidden, switchPin,
} from './edits.ts'
import { isSame } from './json.ts'
import { LAYOUT_KEY, toLayout } from './layout.ts'
import type { Options } from './options.ts'
import { HEX } from './palette.ts'
import type { Mark, PictureLine, PointerAct } from './picture.ts'
import { buildPicture, pictureRows } from './picture.ts'
import type { Order } from './state.ts'
import { readEditor, readLayout, updateEditor, writeLayout } from './state.ts'
import type { SurfaceProps } from './surface.tsx'

type KeyHook = MatchedHook<'ui.key', { readonly component: 'Pane' }>
type PaneHook = MatchedHook<'ui.render', { readonly component: 'Pane' }>

const EDITOR_PANE: PaneOpenArgs = { closeOnEscape: true, focus: true, id: 'chips', title: 'Chips' }

// What the pane's last draw saw, kept here because a render hook cannot write the session state.
export type LastDraw = { isTerminalWithoutKeys: boolean }

type EditOf = (layout: Layout, selection: Selection) => Edit

const EDIT_KEYS: readonly { edit: EditOf; hotkey: string; label: string }[] = [
  { edit: (layout, selection) => moveSelected(layout, selection, -1), hotkey: 'k', label: 'earlier' },
  { edit: (layout, selection) => moveSelected(layout, selection, 1), hotkey: 'j', label: 'later' },
  { edit: switchHidden, hotkey: 'h', label: 'hide' },
  { edit: (layout, selection) => stepDrop(layout, selection, -1), hotkey: 'e', label: 'leaves sooner' },
  { edit: (layout, selection) => stepDrop(layout, selection, 1), hotkey: 'l', label: 'leaves later' },
  { edit: switchPin, hotkey: 'p', label: 'pin' },
]

const WIDTH_KEYS = [{ by: -1, hotkey: 'n', label: 'narrower' }, { by: 1, hotkey: 'w', label: 'wider' }] as const

type Arrow = { by: -1 | 1; isAcrossLines: boolean }

const ARROWS: Readonly<Record<string, Arrow>> = {
  down: { by: 1, isAcrossLines: true },
  left: { by: -1, isAcrossLines: false },
  right: { by: 1, isAcrossLines: false },
  up: { by: -1, isAcrossLines: true },
}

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

const MARK_WORDS: Readonly<Record<Mark, string>> = {
  hidden: ', hidden',
  kept: '',
  left: ', gone at the sample width',
  missing: '',
  off: ', switched off by usage_line',
}

// VS Code and the mobile app draw the label of a button alone, so the label says in words what a color says on the
// terminal.
function stopLabel(text: string, isSelected: boolean, mark: Mark): string {
  return `${text}${isSelected ? ', selected' : ''}${MARK_WORDS[mark]}`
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

function lineKey(line: number): string {
  return `line:${line}`
}

// The edit starts from the stored layout, because the state can be a tick behind an edit of another session, which an
// edit from the state would write over. The state takes the edit behind the store, so a write that the store refuses
// leaves the band and the picture as the store holds them.
async function runEdit($: EngineInterface, edit: EditOf): Promise<void> {
  const [stored, editor] = await Promise.all([$.store.get(LAYOUT_KEY), readEditor($)])
  const next = edit(toLayout(stored), { chip: editor.chip, line: editor.line })
  const layout = toLayout(next.layout)
  await $.store.set(LAYOUT_KEY, layout)
  await writeLayout($, layout)
  await updateEditor($, state => ({ ...state, chip: next.selection.chip, line: next.selection.line }))
}

// A selection steps over the state's layout, which the picture draws, so an arrow selects a stop that the person sees.
async function select($: EngineInterface, step: (layout: Layout, selection: Selection) => Selection): Promise<void> {
  const layout = await readLayout($)
  await updateEditor($, state => {
    const next = step(layout, { chip: state.chip, line: state.line })

    return { ...state, chip: next.chip, line: next.line }
  })
}

// Only the arrows scroll, because the test kit rejects `$.ui.scroll` and raises no `ui.key`. A scroll behind `select`
// or `runEdit` would fail each test that presses or clicks them.
async function showLine($: EngineInterface, line: number): Promise<void> {
  await $.ui.scroll({ in: EDITOR_PANE.id, to: { key: lineKey(line) } })
}

async function runArrow($: EngineInterface, arrow: Arrow, isMove: boolean): Promise<void> {
  const { by, isAcrossLines } = arrow
  if (isMove) {
    const move = isAcrossLines ? moveToBandLine : moveSelected
    await runEdit($, (layout, selection) => move(layout, selection, by))
  } else {
    await select($, (layout, selection) => (isAcrossLines ? stepLine(selection, by) : stepStop(layout, selection, by)))
  }
  await showLine($, (await readEditor($)).line)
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

// A write that the store refuses rejects ahead of the close, so the field stays open with the person's text. An act of
// the pointer that ran ahead of the submit in the order closed the field and selected the stop of the click, where
// the text would not belong.
async function submitGlyph($: EngineInterface, text: string): Promise<void> {
  if (!(await readEditor($)).isFieldOpen) {
    return
  }
  await runEdit($, (layout, selection) => setGlyph(layout, selection, text))
  await closeField($)
}

// An open text field closes with no edit, because it opened with the glyph of another stop, and Enter would write its
// text to the stop of the act.
async function runPointer($: EngineInterface, act: PointerAct): Promise<void> {
  await updateEditor($, state => ({
    ...state,
    chip: act.act === 'line' ? null : act.chip,
    isFieldOpen: false,
    line: act.line,
  }))
  if (act.act === 'place') {
    await runEdit($, (layout, selection) => placeChip(layout, selection, act.toLine, act.before))
  } else if (act.act === 'line') {
    await runEdit($, (layout, selection) => placeBandLine(layout, selection, act.toLine))
  }
}

// A click reaches the pane also while the prompt holds the keys, and the next letter of the person would then land in
// the prompt. The open goes first, so it reads the draw that the person clicked on. The client refuses the keys while
// the prompt holds text, and the act runs either way.
async function withKeys(
  $: EngineInterface, lastDraw: LastDraw, inOrder: Order, act: () => Promise<void>,
): Promise<void> {
  if (lastDraw.isTerminalWithoutKeys) {
    await $.ui.open(EDITOR_PANE)
  }
  await inOrder(act)
}

export async function pointerInEditor(
  $: EngineInterface, data: unknown, lastDraw: LastDraw, inOrder: Order,
): Promise<UiMessageResult> {
  await withKeys($, lastDraw, inOrder, () => runPointer($, data as PointerAct))

  return {}
}

// Esc in an open field closes the field and leaves the pane open. With the field closed, Esc goes on to the client,
// whose `closeOnEscape` closes the pane. An arrow with Ctrl or Meta goes on, and so does each arrow in an open field,
// which moves the cursor of the field. The client waits 50 ms for the answer, so each act runs behind it.
export async function keyInEditor(
  $: EngineInterface, e: Parameters<KeyHook>[1], next: Parameters<KeyHook>[2], inOrder: Order,
): Promise<UiKeyResult> {
  const { isFieldOpen } = await readEditor($)
  if (e.key === 'escape') {
    if (!isFieldOpen) {
      return next(e)
    }
    void inOrder(() => closeField($)).catch(() => undefined)

    return {}
  }
  const arrow = ARROWS[e.key]
  if (arrow === undefined || isFieldOpen || e.ctrl === true || e.meta === true) {
    return next(e)
  }
  void inOrder(() => runArrow($, arrow, e.shift === true)).catch(() => undefined)

  return {}
}

export async function renderEditor(
  $: EngineInterface, e: Parameters<PaneHook>[1], options: Options, inOrder: Order, lastDraw: LastDraw,
) {
  const { isFocused } = e.props
  lastDraw.isTerminalWithoutKeys = e.surface === 'terminal' && !isFocused
  const [layout, editor] = await Promise.all([readLayout($), readEditor($)])
  const selection = heldSelection(layout, { chip: editor.chip, line: editor.line })
  const isIdle = (edit: EditOf) => {
    const next = edit(layout, selection)

    return isSame(next.layout, layout) && isSame(next.selection, selection)
  }
  const picture = buildPicture(layout, editor.width, options.hasUsageLine)
  const { Box, Button, Input, Text } = $.ui.resolve(e)

  let modulePicture = null
  if (e.surface === 'terminal' || e.surface === 'desktop') {
    const { Client } = $.ui.resolve(e)
    // A surface can hand the pane no width, whatever the type says. A width too small then wraps more, where one too
    // large would put chips past the edge of the pane. The column takes one cell of the pane.
    const width = Number.isFinite(e.props.bodyColumns) ? e.props.bodyColumns - 1 : 48
    const rows = pictureRows(picture, selection, width)
    const heights = picture.map((_, line) => rows.filter(row => row?.line === line).length)
    const props: SurfaceProps = { rows, scroll: e.props.scroll }
    // `$.ui.scroll` reveals an element of the hook's tree by its key, and the rows stand inside the module, so the
    // column holds a keyed box for each line, as tall as the rows of the line. The desktop app counts the rows of the
    // column in the cell of the module's rows only inside the `Box` with `mono`.
    modulePicture = (
      <Box mono>
        <Box flexDirection="column" gap={1} width={1}>
          {heights.map((height, line) => <Box height={height} key={lineKey(line)} />)}
        </Box>
        <Client key="picture" module="./surface.tsx" props={props} />
      </Box>
    )
  }

  return (
    <Box flexDirection="column" gap={1}>
      {modulePicture ?? picture.map((line, index) => {
        const isLineSelected = selection.line === index
        const selectOnPress = (chip: string | null) =>
          () => withKeys($, lastDraw, inOrder, () => runPointer($, { act: 'select', chip, line: index }))

        return (
          <Box columnGap={1} flexWrap="wrap" key={lineKey(index)}>
            <Button
              key={`stop:${index}`}
              label={stopLabel(line.heading, isLineSelected && selection.chip === null, 'kept')}
              onPress={selectOnPress(null)}
            />
            {line.glyph !== null && (
              <Text {...(line.glyph.color === null ? {} : { color: HEX[line.glyph.color] })}>{line.glyph.text}</Text>
            )}
            {line.chips.map(chip => {
              const isSelected = isLineSelected && selection.chip === chip.name

              return (
                <Button
                  key={`stop:${index}:${chip.name}`}
                  label={stopLabel(chip.text, isSelected, chip.mark)}
                  onPress={selectOnPress(chip.name)}
                />
              )
            })}
          </Box>
        )
      })}
      <Text dimColor>{stopLine(layout, picture, selection)}</Text>
      <Text dimColor>{widthLine(editor.width, options.hasUsageLine)}</Text>
      {e.surface === 'desktop' && <Text dimColor>A click selects a line or a chip, and a drag moves it.</Text>}
      {!isFocused && <Text dimColor>/chips gives the editor the keys.</Text>}
      {editor.isFieldOpen ? (
        <Input
          key={fieldKey(editor.fieldOpens)}
          label={`Glyph of ${stopName(picture, selection)}`}
          value={glyphOf(layout, selection)}
          onSubmit={text => inOrder(() => submitGlyph($, text))}
        />
      ) : (
        <Box columnGap={2} flexWrap="wrap">
          {EDIT_KEYS.map(({ edit, hotkey, label }) => (
            <Button
              dimColor={!isFocused || isIdle(edit)}
              hotkey={hotkey}
              key={hotkey}
              label={label}
              plain
              onPress={() => withKeys($, lastDraw, inOrder, () => runEdit($, edit))}
            />
          ))}
          <Button
            dimColor={!isFocused}
            hotkey="g"
            key="g"
            label="glyph"
            plain
            onPress={() => withKeys($, lastDraw, inOrder, () => openField($))}
          />
          {WIDTH_KEYS.map(({ by, hotkey, label }) => (
            <Button
              dimColor={!isFocused || stepWidth(editor.width, by) === editor.width}
              hotkey={hotkey}
              key={hotkey}
              label={label}
              plain
              onPress={() => withKeys($, lastDraw, inOrder, async () => {
                await updateEditor($, state => ({ ...state, width: stepWidth(state.width, by) }))
              })}
            />
          ))}
          <Text dimColor>
            {e.surface === 'terminal' ? 'The arrows select and Shift with an arrow moves. ' : ''}Esc closes the pane.
          </Text>
        </Box>
      )}
    </Box>
  )
}
