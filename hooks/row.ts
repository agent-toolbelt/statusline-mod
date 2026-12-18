import type { EngineInterface, MatchedHook } from 'claude-code'

import type { AgentRow } from './agent.ts'
import { agentBody, agentChips, fitAgentRow, resolveLocation, rowBudget } from './agent.ts'
import type { Options } from './options.ts'
import { readAgents, readEnv, readLayout, readPlace } from './state.ts'

type RowHook = MatchedHook<'ui.render', { readonly component: 'AgentRow' }>
type RowProps = Parameters<RowHook>[1]['props']

// A request can carry less effort than the agent was set to, so the agent's own setting comes first.
function agentRow(props: RowProps): AgentRow {
  const effort = props.effort ?? props.lastRequest?.effort

  return {
    contextWindowSize: props.contextWindowSize ?? null,
    cwd: props.cwd,
    description: props.description,
    effort: typeof effort === 'string' ? effort : null,
    label: props.label,
    model: props.model ?? null,
    name: props.name ?? null,
    startTime: props.startTime,
    status: props.status,
    tokenCount: props.tokenCount,
    type: props.type,
  }
}

// The engine asks a row again each five seconds and the tick writes the time each ten, so the clock read here keeps
// the elapsed time right at each draw.
export async function renderAgentRow(
  $: EngineInterface, e: Parameters<RowHook>[1], next: Parameters<RowHook>[2], options: Options,
) {
  const { props } = e
  if (!options.hasAgentRows) {
    return next(e)
  }
  const [agents, place, env, layout, now] = await Promise.all([
    readAgents($), readPlace($), readEnv($), readLayout($), $.clock.now(),
  ])
  const row = agentRow(props)
  // A row with a parent sits one level down at least, also before a read of the list holds it.
  const level = props.parentId === undefined ? 0 : agents.levels[props.id] ?? 1
  const location = resolveLocation(row, agents.places[props.cwd], place)
  const line = props.kind === 'in_process_teammate' ? layout.rows.teammate : layout.rows.subagent
  const chips = fitAgentRow(agentChips(row, location, now), line, layout.rows.glyphs, rowBudget(props.columns, level))
  const body = agentBody(chips, env.hasColor)

  // An empty body hides the row, so a row with nothing to show keeps the engine's.
  return body === '' ? next(e) : next({ ...e, props: { ...props, body } })
}
