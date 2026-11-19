import type { EngineInterface, MatchedHook } from 'claude-code'

import type { EnvFacts, SessionFacts } from '../types/index.d.ts'
import {
  composeLine, PLACE_DROP, placeChips, SESSION_DROP, sessionChips, USAGE_DROP, USAGE_GLYPH, usageChips,
} from './lines.ts'
import type { Options } from './options.ts'
import type { Chip, Span } from './palette.ts'
import { HEX, SEPARATOR } from './palette.ts'
import { readEnv, readNow, readPlace, readSession, readUsage } from './state.ts'
import { mergeUsage, staleAfterMs } from './usage.ts'
import type { UsageView } from './usage.ts'

type BandHook = MatchedHook<'ui.render', { readonly component: 'AbovePrompt' }>

function joined(chips: readonly Chip[]): Span[] {
  return chips.flatMap((chip, at) => (at === 0 ? chip.spans : [SEPARATOR, ...chip.spans]))
}

// The fetched numbers and the identity belong to the stock login. Elsewhere the engine's own windows alone can open
// the line.
async function usageView(
  $: EngineInterface, facts: SessionFacts, env: EnvFacts, now: number, options: Options,
): Promise<UsageView> {
  const usage = await readUsage($)
  const isStock = !env.isCustomEndpoint && usage.credential === 'bearer'

  return mergeUsage(
    { session: facts.liveSession, week: facts.liveWeek },
    isStock ? usage.usage : null,
    isStock ? usage.profile.identity : null,
    now,
    staleAfterMs(options.usageIntervalSeconds),
  )
}

export async function renderBand(
  $: EngineInterface, e: Parameters<BandHook>[1], next: Parameters<BandHook>[2], options: Options,
) {
  if (e.props.hasSurvey) {
    return next(e)
  }
  const facts = await readSession($)
  const place = await readPlace($)
  const env = await readEnv($)
  // The tick's write redraws the band, and the clock keeps an age right when a step redraws it between two ticks.
  const time = Math.max(await readNow($), await $.clock.now())
  // Where the terminal draws no hyperlink, the engine writes the address out after the text.
  const hasLinks = options.hasLinks && (e.surface !== 'terminal' || env.hasTerminalLinks)
  const width = e.props.bodyColumns
  const usage = options.hasUsageLine ? usageChips(await usageView($, facts, env, time, options), time) : []
  const lines = [
    composeLine(sessionChips(facts, time), options.hiddenChips, width, SESSION_DROP),
    composeLine(placeChips(place, env.home, hasLinks), options.hiddenChips, width, PLACE_DROP),
    composeLine(usage, options.hiddenChips, width, USAGE_DROP, USAGE_GLYPH),
  ].filter(line => line.length > 0)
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
