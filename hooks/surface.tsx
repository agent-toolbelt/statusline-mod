import type { ClientModule } from 'claude-code'

import type { PictureRows, Run } from './picture.ts'

export type SurfaceProps = { rows: PictureRows }

// The module takes no value from the hooks, whose imports it could not take as they are spelled, so it holds its own
// copy of the editor's looks.
const BAR = { backgroundColor: 'claude', color: 'inverseText' } as const
const DIM = { dimColor: true } as const

const Surface: ClientModule<SurfaceProps> = ({ rows }, surface) => {
  const { Box, Text } = surface.elements
  const drawRun = ({ look, text }: Run) => {
    if (look.kind === 'chip') {
      const parts = look.parts.map(part => {
        const color = part.color === null || look.isSelected ? {} : { color: part.color }
        const weight = part.isBold ? { weight: 'bold' as const } : {}

        return <Text {...color} {...weight}>{part.text}</Text>
      })

      return <Text {...(look.isSelected ? BAR : {})}>{parts}</Text>
    }
    if (look.kind === 'dim') {
      return <Text {...(look.isSelected ? BAR : DIM)} strikethrough={look.isStruck}>{text}</Text>
    }
    if (look.kind === 'heading') {
      return <Text {...(look.isSelected ? BAR : {})}>{text}</Text>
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
