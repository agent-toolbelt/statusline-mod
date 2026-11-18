import type { EngineInterface, MatchedHook } from 'claude-code'

import { composeLine, SESSION_DROP, sessionChips } from './lines.ts'
import type { Options } from './options.ts'
import type { Chip, Span } from './palette.ts'
import { HEX, SEPARATOR } from './palette.ts'
import { readNow, readSession } from './state.ts'

type BandHook = MatchedHook<'ui.render', { readonly component: 'AbovePrompt' }>

function joined(chips: readonly Chip[]): Span[] {
  return chips.flatMap((chip, at) => (at === 0 ? chip.spans : [SEPARATOR, ...chip.spans]))
}

export async function renderBand(
  $: EngineInterface, e: Parameters<BandHook>[1], next: Parameters<BandHook>[2], options: Options,
) {
  if (e.props.hasSurvey) {
    return next(e)
  }
  const facts = await readSession($)
  // The tick's write redraws the band, and the clock keeps an age right when a step redraws it between two ticks.
  const time = Math.max(await readNow($), await $.clock.now())
  const lines = [composeLine(sessionChips(facts, time), options.hiddenChips, e.props.bodyColumns, SESSION_DROP)]
    .filter(line => line.length > 0)
  if (lines.length === 0) {
    return next(e)
  }
  const { Box, Link, Text } = $.ui.resolve(e)

  return (
    <Box flexDirection="column">
      {lines.map(line => (
        <Text maxLines={1} wrap="truncate-end">
          {joined(line).map(part => {
            const color = part.color === null ? {} : { color: HEX[part.color] }
            const weight = part.isBold ? { weight: 'bold' as const } : {}
            const text = <Text {...color} {...weight}>{part.text}</Text>

            return part.href === null ? text : <Link href={part.href}>{text}</Link>
          })}
        </Text>
      ))}
    </Box>
  )
}
