import type { AgentStatus } from 'claude-code'

import type { AgentPlace, PlaceFacts } from '../types/index.d.ts'
import { chipWidth, fitLine, lineWidth, takeCells } from './fit.ts'
import { formatDuration, formatTokens } from './format.ts'
import { branchChip, effortChip, ratioSpans } from './lines.ts'
import type { Chip } from './palette.ts'
import { fillColor, joinChips, paintSgr, sanitize, span } from './palette.ts'

export type AgentRow = {
  contextWindowSize: number | null; cwd: string; description: string; effort: string | null
  label: string; model: string | null; name: string | null; startTime: number
  status: AgentStatus; tokenCount: number; type: string
}

type AgentLocation =
  | { branch: string; isOnDefaultBranch: boolean; kind: 'branch'; repo: string }
  | { kind: 'cwd'; text: string }
  | null

const AGENT_DROP: readonly string[] = ['branch', 'cwd', 'elapsed', 'effort', 'model', 'context_tokens', 'status']

const FALLBACK_COLUMNS = 80
const CONNECTOR_CELLS = 2
const ACTIVITY_FLOOR = 6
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
  if (cwd === '' || cwd === session?.cwd || agentPlace === undefined) {
    return null
  }
  if (agentPlace === null) {
    return { kind: 'cwd', text: folderName(cwd) }
  }
  const git = session === null || session.isMissing ? null : session.git
  const isSessionRepo = git !== null && git.commonDir === agentPlace.commonDir
  if (isSessionRepo && git.branch === agentPlace.branch) {
    return null
  }
  const repo = isSessionRepo ? git.repoName ?? agentPlace.repoName : agentPlace.repoName

  return { branch: agentPlace.branch, isOnDefaultBranch: agentPlace.isOnDefaultBranch, kind: 'branch', repo }
}

// Each candidate is cleaned before the choice: one that is empty after the cleaning must leave the choice to the
// next, and the activity is hidden where it equals the name in this cleaned form.
function nameText(row: AgentRow): string | null {
  return [row.name ?? '', row.description].map(sanitize).find(text => text !== '') ?? null
}

function typeChip(row: AgentRow): Chip | null {
  const type = span(row.type, 'comment')

  return type.text === '' ? null : { name: 'type', spans: [type] }
}

function locationChip(location: AgentLocation): Chip | null {
  if (location === null) {
    return null
  }
  if (location.kind === 'cwd') {
    return { name: 'cwd', spans: [span(`⌂ ${location.text}`, 'cyan')] }
  }
  return branchChip(location.repo, location.branch, location.isOnDefaultBranch, false)
}

// Until the engine holds a progress summary, its label is the description, which also names an agent with no name of
// its own.
function activityChip(row: AgentRow, name: string | null): Chip | null {
  const label = sanitize(row.label)

  return label === '' || label === name ? null : { name: 'activity', spans: [span(label, 'comment')] }
}

function contextChip(row: AgentRow): Chip | null {
  const size = row.contextWindowSize
  if (size === null || size <= 0) {
    return null
  }
  const used = Math.min(Math.max(row.tokenCount, 0), size)
  const share = (used * 100) / size

  return {
    name: 'context_tokens',
    spans: ratioSpans(formatTokens(used), formatTokens(size), `${Math.round(share)}%`, 'blue', fillColor(share)),
  }
}

function elapsedChip(row: AgentRow, now: number): Chip | null {
  const start = row.startTime
  if (now < start) {
    return null
  }
  return { name: 'elapsed', spans: [span(formatDuration(now - start), 'comment')] }
}

function modelChip(row: AgentRow): Chip | null {
  const model = span(row.model ?? '', 'magenta')

  return model.text === '' ? null : { name: 'model', spans: [model] }
}

export function agentChips(row: AgentRow, location: AgentLocation, now: number): Chip[] {
  const name = nameText(row)

  return [
    name === null ? null : { name: 'name', spans: [span(name, 'white')] },
    typeChip(row),
    locationChip(location),
    { name: 'status', spans: [span(row.status, 'comment')] },
    activityChip(row, name),
    contextChip(row),
    elapsedChip(row, now),
    modelChip(row),
    effortChip(row.effort),
  ].filter(chip => chip !== null)
}

// The cut gives up one cell more than the row is over, for its ellipsis. It is made on the chip's text as a whole,
// where the bounds of the parts are lost, so what is left takes the first part's color.
function shrink(chips: readonly Chip[], name: string, budget: number, floor: number, isDroppable: boolean): Chip[] {
  const over = lineWidth(chips) - budget
  const chip = chips.find(one => one.name === name)
  if (over <= 0 || chip === undefined) {
    return [...chips]
  }
  const keep = chipWidth(chip) - over - 1
  if (keep < floor && isDroppable) {
    return chips.filter(one => one !== chip)
  }
  const kept = takeCells(chip.spans.map(part => part.text).join(''), Math.max(keep, floor))
  const cut = { name, spans: [span(`${kept}…`, chip.spans[0]?.color ?? undefined)] }

  return chips.map(one => (one === chip ? cut : one))
}

// Many agents of a session share one type, so the type tells a row apart least and is the first chip to leave. The
// activity is a sentence, which still reads after a cut, and each chip of the drop order is one value, which reads
// only whole. So the row shortens the activity next and drops those chips after it. Under six cells the activity is a
// stub, and it leaves. Where an agent works, its branch or its folder, tells less about the agent than its figures, so
// the place heads the drop order. The status shows in each state of the agent and reads only whole, so it ends the
// drop order: each figure leaves before it, and it leaves before the name loses a cell. The name says which agent a
// row belongs to: it stays, and it is cut only once the drop order is used up.
export function fitAgentRow(chips: readonly Chip[], budget: number): Chip[] {
  const afterType = fitLine(chips, budget, ['type'])
  const fitted = fitLine(shrink(afterType, 'activity', budget, ACTIVITY_FLOOR, true), budget, AGENT_DROP)

  return shrink(fitted, 'name', budget, NAME_FLOOR, false)
}

export function agentBody(chips: readonly Chip[], hasColor: boolean): string {
  return paintSgr(joinChips(chips), hasColor)
}
