import type { EngineInterface, MatchedHook } from 'claude-code'

import type { EnvFacts, SessionFacts, UsageFacts } from '../types/index.d.ts'
import { accountOf } from './fetch.ts'
import {
  composeLine, PLACE_DROP, placeChips, SESSION_DROP, sessionChips, USAGE_DROP, USAGE_GLYPH, usageChips,
} from './lines.ts'
import type { Options } from './options.ts'
import { HEX, joinChips } from './palette.ts'
import { readEnv, readNow, readPlace, readSession, readUsage } from './state.ts'
import { mergeUsage, staleAfterMs } from './usage.ts'
import type { UsageView } from './usage.ts'

type BandHook = MatchedHook<'ui.render', { readonly component: 'AbovePrompt' }>
type ListHook = MatchedHook<'ui.render', { readonly component: 'AbovePromptList' }>

// The engine keeps these cells at the right end of the band for its collapse control. The rule runs through them to
// the edge of the band's column.
const CONTROL_CELLS = 5

// The fetched facts and the email belong to the stock login, and to the login that the usage round's memory names:
// after a reload, or after a write that did not land, the state's facts can be a different login's. Elsewhere the
// engine's own windows alone can open the line.
function usageView(usage: UsageFacts, facts: SessionFacts, env: EnvFacts, now: number, options: Options): UsageView {
  const isStock = !env.isCustomEndpoint && usage.credential === 'bearer'
  const account = isStock ? accountOf(usage) : null

  return mergeUsage(
    { session: facts.liveSession, week: facts.liveWeek },
    account === null ? null : usage,
    account === null ? null : account.email,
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
  const [facts, place, env, stored, clock, usageFacts] = await Promise.all([
    readSession($), readPlace($), readEnv($), readNow($), $.clock.now(), options.hasUsageLine ? readUsage($) : null,
  ])
  // The tick's write redraws the band, and the clock keeps an age right when a step redraws it between two ticks.
  const time = Math.max(stored, clock)
  // Where the terminal draws no hyperlink, the engine writes the address out after the text.
  const hasLinks = options.hasLinks && (e.surface !== 'terminal' || env.hasTerminalLinks)
  // A surface that gives no width sets no limit. Compared with a width that is no number, each line would read as
  // too wide and lose each chip of its drop order.
  const width = Number.isFinite(e.props.bodyColumns) ? e.props.bodyColumns : Infinity
  const usage = usageFacts === null ? [] : usageChips(usageView(usageFacts, facts, env, time, options), time)
  const lines = [
    composeLine(sessionChips(facts, time), options.hiddenChips, width, SESSION_DROP),
    composeLine(placeChips(place, env.home, hasLinks), options.hiddenChips, width, PLACE_DROP),
    composeLine(usage, options.hiddenChips, width, USAGE_DROP, USAGE_GLYPH),
  ].filter(line => line.length > 0)
  if (lines.length === 0) {
    return next(e)
  }
  const { Box, Link, Text } = $.ui.resolve(e)
  // A surface that gives no width gets no rule, because a rule has no length of its own. The engine cuts a Text at
  // the width of the band's body, so a Box of the rule's width takes the rule past it. The prompt's own rules use the
  // same theme key, which gives the rule their color in each theme.
  const rules = Number.isFinite(width) ? ['─'.repeat(width + CONTROL_CELLS)] : []

  return (
    <Box flexDirection="column">
      {rules.map(rule => (
        <Box width={rule.length}>
          <Text color="promptBorder">{rule}</Text>
        </Box>
      ))}
      {lines.map(line => (
        <Text maxLines={1} wrap="truncate-end">
          {joinChips(line).map(part => {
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

// The engine stacks the rows of the band in the load order of the mods. The status line belongs next to the prompt,
// so its row goes below the rows of the other mods.
export function renderBandList($: EngineInterface, e: Parameters<ListHook>[1], next: Parameters<ListHook>[2]) {
  const own = e.props.rows.filter(row => row.plugin === $.plugin.name)
  const others = e.props.rows.filter(row => row.plugin !== $.plugin.name)

  return next({ ...e, props: { ...e.props, rows: [...others, ...own] } })
}
