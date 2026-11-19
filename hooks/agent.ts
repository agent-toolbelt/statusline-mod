import type { AgentPlace, PlaceFacts } from '../types/index.d.ts'
import { cellWidth, chipWidth, fitLine, takeCells } from './fit.ts'
import { formatDuration, formatTokens } from './format.ts'
import type { Chip, Color } from './palette.ts'
import { fillColor, paintSgr, sanitize, SEPARATOR, span } from './palette.ts'

export type AgentRow = {
  contextWindowSize: number | null; cwd: string | null; description: string; effort: string | null
  label: string | null; model: string | null; name: string | null; startTime: number | null
  tokenCount: number | null; type: string
}

export type AgentLocation =
  | { isOnDefaultBranch: boolean; kind: 'branch'; text: string }
  | { kind: 'cwd'; text: string }
  | null

export const AGENT_DROP: readonly string[] = ['effort', 'model', 'context_tokens', 'elapsed']

const FALLBACK_COLUMNS = 80
const CONNECTOR_CELLS = 2
const ACTIVITY_FLOOR = 6
const LOCATION_FLOOR = 4
const NAME_FLOOR = 1

export function agentLevels(agents: readonly { id: string; parentId?: string }[]): Record<string, number> {
  const parents = new Map(agents.map(agent => [agent.id, agent.parentId]))

  return Object.fromEntries(agents.map(agent => {
    let level = 0
    let parent = agent.parentId
    // Parents that loop would hold the tick for ever, so the count stops at the length of the list.
    while (parent !== undefined && level < agents.length) {
      level += 1
      parent = parents.get(parent)
    }
    return [agent.id, level]
  }))
}

// A width that no terminal has reads as no width, so a bad prop cannot cut a row to nothing.
export function rowBudget(columns: number | undefined, level: number): number {
  const width = columns !== undefined && columns >= 10 && columns <= 4000 ? columns : FALLBACK_COLUMNS

  return width - CONNECTOR_CELLS * level
}

// A Windows directory splits at either separator, so it gives its folder too.
function folderName(path: string): string {
  const name = path.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) ?? ''

  return name === '' ? path : name
}

// A directory that is not read yet shows no chip, so a folder chip never stands in for a repository's for a tick.
// The band names the session's repository after its remote, so a row in that repository takes the band's name.
export function resolveLocation(
  row: AgentRow, agentPlace: AgentPlace | null | undefined, session: PlaceFacts | null,
): AgentLocation {
  const { cwd } = row
  if (cwd === null || cwd === '' || cwd === session?.cwd || agentPlace === undefined) {
    return null
  }
  if (agentPlace === null) {
    return { kind: 'cwd', text: folderName(cwd) }
  }
  const git = session?.git ?? null
  const isSessionRepo = git !== null && git.commonDir === agentPlace.commonDir
  if (isSessionRepo && git.branch === agentPlace.branch) {
    return null
  }
  const repo = isSessionRepo ? git.repoName ?? agentPlace.repoName : agentPlace.repoName

  return { isOnDefaultBranch: agentPlace.isOnDefaultBranch, kind: 'branch', text: `${repo}/${agentPlace.branch}` }
}

// The texts come from a model or a person, so each one is compared and measured as the row will draw it.
function nameText(row: AgentRow): string | null {
  return [row.name ?? '', row.type, row.description].map(sanitize).find(text => text !== '') ?? null
}

// A repository name holds no slash, so the first one ends it.
function locationChip(location: AgentLocation): Chip | null {
  if (location === null) {
    return null
  }
  const { text } = location
  if (location.kind === 'cwd') {
    return { name: 'cwd', spans: [span(`⌂ ${text}`, 'cyan')] }
  }
  const at = text.includes('/') ? text.indexOf('/') : text.length
  const branch = span(text.slice(at), location.isOnDefaultBranch ? 'green' : 'magenta')

  return { name: 'branch', spans: [span(`⎇ ${text.slice(0, at)}`, 'cyan'), branch] }
}

function activityChip(row: AgentRow, name: string | null): Chip | null {
  const label = sanitize(row.label ?? '')

  return label === '' || label === name ? null : { name: 'activity', spans: [span(label, 'comment')] }
}

function contextChip(row: AgentRow): Chip | null {
  const size = row.contextWindowSize
  if (size === null || size <= 0) {
    return null
  }
  const used = Math.min(Math.max(row.tokenCount ?? 0, 0), size)
  const share = (used * 100) / size

  return {
    name: 'context_tokens',
    spans: [
      span(formatTokens(used), 'blue'),
      span('/', 'comment'),
      span(formatTokens(size), 'blue'),
      span(' (', 'comment'),
      span(`${Math.round(share)}%`, fillColor(share)),
      span(')', 'comment'),
    ],
  }
}

function elapsedChip(row: AgentRow, now: number): Chip | null {
  const start = row.startTime
  if (start === null || now < start) {
    return null
  }
  return { name: 'elapsed', spans: [span(formatDuration(now - start), 'comment')] }
}

function modelChip(row: AgentRow): Chip | null {
  const model = span(row.model ?? '', 'magenta')

  return model.text === '' ? null : { name: 'model', spans: [model] }
}

const EFFORT_COLORS: ReadonlyMap<string, Color> = new Map([
  ['high', 'magenta'],
  ['low', 'comment'],
  ['max', 'magenta'],
  ['medium', 'comment'],
  ['xhigh', 'magenta'],
])

// A value outside the engine's levels is no level that a person chose.
function effortChip(row: AgentRow): Chip | null {
  const level = row.effort
  const color = level === null ? undefined : EFFORT_COLORS.get(level)

  return level === null || color === undefined ? null : { name: 'effort', spans: [span(level, color, true)] }
}

export function agentChips(row: AgentRow, location: AgentLocation, now: number): Chip[] {
  const name = nameText(row)

  return [
    name === null ? null : { name: 'name', spans: [span(name, 'white')] },
    locationChip(location),
    activityChip(row, name),
    contextChip(row),
    elapsedChip(row, now),
    modelChip(row),
    effortChip(row),
  ].filter(chip => chip !== null)
}

function rowWidth(chips: readonly Chip[]): number {
  const gaps = cellWidth(SEPARATOR.text) * Math.max(chips.length - 1, 0)

  return chips.reduce((sum, chip) => sum + chipWidth(chip), gaps)
}

// The cut gives up one cell more than the row is over, for its ellipsis. One color is enough for a chip cut this
// short, so it takes the color of its first part. A chip that its floor holds whole keeps its text, since an ellipsis
// there would mark a cut that took nothing.
function shrink(chips: readonly Chip[], name: string, budget: number, floor: number, isDropped: boolean): Chip[] {
  const over = rowWidth(chips) - budget
  const chip = chips.find(one => one.name === name)
  if (over <= 0 || chip === undefined) {
    return [...chips]
  }
  const keep = chipWidth(chip) - over - 1
  if (keep < floor && isDropped) {
    return chips.filter(one => one !== chip)
  }
  const text = chip.spans.map(part => part.text).join('')
  const kept = takeCells(text, Math.max(keep, floor))
  if (kept === text) {
    return [...chips]
  }
  const cut = { name, spans: [span(`${kept}…`, chip.spans[0]?.color ?? undefined)] }

  return chips.map(one => (one === chip ? cut : one))
}

// A summary cut short still says what the agent does, and a cut number says nothing, so the activity gives way
// before any metric. Below six cells it says nothing either. The name and the place tell one row from the next, so
// they never leave, and they shrink only once the metrics are gone.
export function fitAgentRow(chips: readonly Chip[], budget: number): Chip[] {
  const fitted = fitLine(shrink(chips, 'activity', budget, ACTIVITY_FLOOR, true), budget, AGENT_DROP)
  const placed = shrink(shrink(fitted, 'branch', budget, LOCATION_FLOOR, false), 'cwd', budget, LOCATION_FLOOR, false)

  return shrink(placed, 'name', budget, NAME_FLOOR, false)
}

export function agentBody(chips: readonly Chip[], hasColor: boolean): string {
  return paintSgr(chips.flatMap((chip, at) => (at === 0 ? chip.spans : [SEPARATOR, ...chip.spans])), hasColor)
}
