import type { ClientModule, SiteScroll } from 'claude-code'

import type { Selection } from './edits.ts'
import type { PictureRow, PictureRows, PointerAct, Run } from './picture.ts'

export type SurfaceProps = { rows: PictureRows; scroll: SiteScroll }

type Carried = { isBandLine: boolean; stop: Selection }
type SurfaceState = { carried: Carried | null; mark: Selection | null }
type Cell = { row: PictureRow; stop: Selection | null }

const REST: SurfaceState = { carried: null, mark: null }

// The module takes no value from the hooks, whose imports it could not take as they are spelled, so it holds its own
// copy of the editor's looks.
const BAR = { backgroundColor: 'claude', color: 'inverseText' } as const
const DIM = { dimColor: true } as const

function isSameStop(one: Selection | null, other: Selection | null): boolean {
  return one?.chip === other?.chip && one?.line === other?.line
}

// A drag reports the cell under the pointer past the edges of the region too, where a person lets a chip go beside the
// picture to drop it nowhere, so such a cell belongs to nothing. A throw would unmount the module.
function cellAt(rows: PictureRows, columns: number, x: number, y: number): Cell | null {
  const row = rows[y]
  if (row === undefined || row === null || x < 0 || x >= columns) {
    return null
  }
  let end = 0
  for (const run of row.runs) {
    end += run.cells
    if (x < end) {
      return { row, stop: run.stop }
    }
  }
  return { row, stop: null }
}

// A line takes a chip of its own, and a line of the status line also takes a chip of another line of the status line,
// as the two pools of chips rule. The mark is the stop that the act would act on.
function released(carried: Carried, cell: Cell | null): { act: PointerAct; mark: Selection | null } {
  const { chip, line } = carried.stop
  const select: { act: PointerAct; mark: null } = { act: { act: 'select', chip, line }, mark: null }
  if (cell === null) {
    return select
  }
  const toLine = cell.row.line
  const heading = { chip: null, line: toLine }
  const isBandMove = carried.isBandLine && cell.row.isBandLine
  if (chip === null) {
    return isBandMove && toLine !== line ? { act: { act: 'line', line, toLine }, mark: heading } : select
  }
  if (toLine !== line && !isBandMove) {
    return select
  }
  const before = cell.stop?.chip ?? null
  if (before === null) {
    return { act: { act: 'place', before: null, chip, line, toLine }, mark: heading }
  }
  return before === chip && toLine === line
    ? select
    : { act: { act: 'place', before, chip, line, toLine }, mark: { chip: before, line: toLine } }
}

const Surface: ClientModule<SurfaceProps, SurfaceState> = ({ rows, scroll }, surface) => {
  const { Box, Text } = surface.elements
  // `surface.state` shows a write only at the next call, and a quick click brings its press and its release inside one
  // frame. The listener reads and writes this variable, so the release sees the carry that its press wrote.
  let current = surface.state ?? REST
  const write = (next: SurfaceState) => {
    current = next
    surface.setState(next)
  }
  // A release on a row that the window of the pane does not show drops nothing, since the person sees neither the line
  // that would take the chip nor its mark. A press comes from a row that shows.
  const shownCellAt = (x: number, y: number) =>
    y >= scroll.offset && y < scroll.offset + scroll.bodyRows ? cellAt(rows, surface.columns, x, y) : null

  // The client delivers one message per frame, so the module posts the act at the release alone.
  surface.onPointer(event => {
    const { carried } = current
    if (event.type === 'down' && event.button === 'left') {
      const cell = cellAt(rows, surface.columns, event.x, event.y)
      if (cell !== null && cell.stop !== null) {
        write({ carried: { isBandLine: cell.row.isBandLine, stop: cell.stop }, mark: null })
      }
    } else if (event.type === 'move' && carried !== null) {
      const { mark } = released(carried, shownCellAt(event.x, event.y))
      if (!isSameStop(mark, current.mark)) {
        write({ carried, mark })
      }
    } else if (event.type === 'up' && carried !== null) {
      surface.post(released(carried, shownCellAt(event.x, event.y)).act)
      write(REST)
    }
  })

  // The picture keeps its places while a stop is carried, so the bar stands on the carried stop alone, and the underline
  // shows the stop that a release would act on.
  const drawRun = ({ look, stop, text }: Run) => {
    const isMarked = current.mark !== null && isSameStop(stop, current.mark)
    const isBarred = (isSelected: boolean) =>
      current.carried === null ? isSelected : isSameStop(stop, current.carried.stop)
    if (look.kind === 'chip') {
      const isBar = isBarred(look.isSelected)
      const parts = look.parts.map(part => {
        const color = part.color === null || isBar ? {} : { color: part.color }
        const weight = part.isBold ? { weight: 'bold' as const } : {}

        return <Text {...color} {...weight}>{part.text}</Text>
      })

      return <Text {...(isBar ? BAR : {})} underline={isMarked}>{parts}</Text>
    }
    if (look.kind === 'dim') {
      return (
        <Text {...(isBarred(look.isSelected) ? BAR : DIM)} strikethrough={look.isStruck} underline={isMarked}>
          {text}
        </Text>
      )
    }
    if (look.kind === 'heading') {
      return <Text {...(isBarred(look.isSelected) ? BAR : {})} underline={isMarked}>{text}</Text>
    }
    return look.color === null ? text : <Text color={look.color}>{text}</Text>
  }

  // Each row reads left to right, as the rows count their cells. A glyph can hold the letters of a right-to-left
  // script, which `sanitize` lets in, and where such a glyph starts a row, a surface that orders the letters itself
  // would draw the row flush right and reversed.
  return (
    <Box flexDirection="column">
      {rows.map(row =>
        row === null ? (
          <Text wrap="truncate-end">{' '}</Text>
        ) : (
          <Text dir="ltr" wrap="truncate-end">
            {row.runs.map(drawRun)}
          </Text>
        ),
      )}
    </Box>
  )
}

export default Surface
