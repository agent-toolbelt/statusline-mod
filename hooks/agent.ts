import type { AgentStatus } from 'claude-code'

import type { AgentPlace, LineLayout, PlaceFacts } from '../types/index.d.ts'
import { cellWidth, lineWidth, takeCells } from './fit.ts'
import { formatDuration, formatTokens } from './format.ts'
import { branchChip, effortChip, layoutChips, lineGlyph, ratioSpans, withLineGlyph } from './lines.ts'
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
    return { name: 'cwd', spans: [span(location.text, 'cyan')] }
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

// The cut gives up one cell more than the row is over, for its ellipsis. The cut chips, `activity` and `name`, are no
// place chips, so a glyph of theirs is a part of its own, which stays whole in front of the cut. The text behind it is
// cut as a whole, where the bounds of its parts are lost, so what is left takes the color of its first part. The floor
// is the least of the text that still reads, so it counts the text alone.
function shrink(
  chips: readonly Chip[], glyphs: Readonly<Record<string, string>>, name: string, budget: number, floor: number,
  isDroppable: boolean,
): Chip[] {
  const over = lineWidth(chips) - budget
  const chip = chips.find(one => one.name === name)
  if (over <= 0 || chip === undefined) {
    return [...chips]
  }
  const glyph = (glyphs[name] ?? '') === '' ? [] : chip.spans.slice(0, 1)
  const parts = chip.spans.slice(glyph.length)
  const text = parts.map(part => part.text).join('')
  const keep = cellWidth(text) - over - 1
  if (keep < floor && isDroppable) {
    return chips.filter(one => one !== chip)
  }
  const kept = takeCells(text, Math.max(keep, floor))
  const cut = { name, spans: [...glyph, span(`${kept}…`, parts[0]?.color ?? undefined)] }

  return chips.map(one => (one === chip ? cut : one))
}

// The activity is a sentence, which still reads after a cut, so it is cut short at its turn. Under six cells it is a
// stub, and it leaves. Each other chip is one value, which reads only whole, so it leaves at its turn. The name says
// which agent a row belongs to: it stays, and it is cut only once the order of drops is used up.
export function fitAgentRow(
  chips: readonly Chip[], line: LineLayout, glyphs: Readonly<Record<string, string>>, budget: number,
): Chip[] {
  const glyph = lineGlyph(line)
  const width = glyph === null ? budget : budget - cellWidth(glyph.text)
  let fitted = layoutChips(chips, line, glyphs)
  for (const name of line.drop) {
    if (lineWidth(fitted) <= width) {
      break
    }
    fitted = name === 'activity'
      ? shrink(fitted, glyphs, name, width, ACTIVITY_FLOOR, true)
      : fitted.filter(chip => chip.name !== name)
  }
  return withLineGlyph(shrink(fitted, glyphs, 'name', width, NAME_FLOOR, false), glyph)
}

export function agentBody(chips: readonly Chip[], hasColor: boolean): string {
  return paintSgr(joinChips(chips), hasColor)
}
