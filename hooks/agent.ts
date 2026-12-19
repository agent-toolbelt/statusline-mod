import type { AgentStatus } from 'claude-code'

import type { AgentPlace, LineLayout, PlaceFacts } from '../types/index.d.ts'
import { cellWidth, lineWidth, takeCells } from './fit.ts'
import { formatDuration } from './format.ts'
import { branchChip, composeLine, contextTokensChip, effortChip, withGlyph } from './lines.ts'
import type { Chip } from './palette.ts'
import { joinChips, paintSgr, sanitize, span } from './palette.ts'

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
// next, and the activity and the description are hidden where they equal the name in this cleaned form.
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

// The description names an agent with no name of its own, and until the engine holds a progress summary the label is
// the description, so a text that equals the name stands on the row already and gives no chip.
function taskChip(chipName: 'activity' | 'description', text: string, name: string | null): Chip | null {
  const clean = sanitize(text)

  return clean === '' || clean === name ? null : { name: chipName, spans: [span(clean, 'comment')] }
}

function contextChip(row: AgentRow): Chip | null {
  const size = row.contextWindowSize
  if (size === null || size <= 0) {
    return null
  }
  const used = Math.min(Math.max(row.tokenCount, 0), size)
  const share = (used * 100) / size

  return contextTokensChip(used, size, share)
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
    taskChip('activity', row.label, name),
    contextChip(row),
    elapsedChip(row, now),
    modelChip(row),
    effortChip(row.effort),
    taskChip('description', row.description, name),
  ].filter(chip => chip !== null)
}

// The cut gives up one cell more than the row is over, for its ellipsis. A glyph stays whole, so the cut takes the
// chip as `agentChips` built it and puts the glyph back on in front. Its text is cut as a whole, where the bounds of
// its parts are lost, so what is left takes the color of its first part. The floor is the least of the text that still
// reads, so it counts the text alone.
function shrink(
  fitted: readonly Chip[], chip: Chip | undefined, glyph: string, over: number, floor: number, isDroppable: boolean,
): Chip[] {
  const laid = fitted.find(one => one.name === chip?.name)
  if (over <= 0 || chip === undefined || laid === undefined) {
    return [...fitted]
  }
  const text = chip.spans.map(part => part.text).join('')
  const keep = cellWidth(text) - over - 1
  if (keep < floor && isDroppable) {
    return fitted.filter(one => one !== laid)
  }
  const kept = takeCells(text, Math.max(keep, floor))
  const cut = withGlyph({ name: chip.name, spans: [span(`${kept}…`, chip.spans[0]?.color ?? undefined)] }, glyph)

  return fitted.map(one => (one === laid ? cut : one))
}

// Until the engine holds a progress summary, the label is the description, so a row that shows both would hold one
// text twice. The texts are those of the chips that `agentChips` built, so a glyph of one of the two does not set them
// apart.
function repeatsDescription(chips: readonly Chip[]): boolean {
  const text = (name: string) => chips.find(chip => chip.name === name)?.spans.map(part => part.text).join('')

  return text('activity') === text('description')
}

// The activity is a sentence, which still reads after a cut, so it is cut short at its turn. Under six cells it is a
// stub, and it leaves. The type, the place, the status and each figure are one value, which reads only whole, so each
// leaves at its turn. The description leaves whole at its turn too. The name says which agent a row belongs to: it
// stays, and it is cut only once the order of drops is used up.
export function rowFit(
  chips: readonly Chip[], glyphs: Readonly<Record<string, string>>,
): (laid: readonly Chip[], width: number, drop: readonly string[]) => Chip[] {
  return (laid, width, drop) => {
    const fit = (start: readonly Chip[]): Chip[] => {
      let fitted = start
      let over = lineWidth(fitted) - width
      for (const name of drop) {
        if (over <= 0) {
          break
        }
        fitted = name === 'activity'
          ? shrink(fitted, chips.find(chip => chip.name === name), glyphs[name] ?? '', over, ACTIVITY_FLOOR, true)
          : fitted.filter(chip => chip.name !== name)
        over = lineWidth(fitted) - width
      }
      return shrink(fitted, chips.find(chip => chip.name === 'name'), glyphs['name'] ?? '', over, NAME_FLOOR, false)
    }
    const showsBoth = ['activity', 'description'].every(name => laid.some(chip => chip.name === name))
    if (!showsBoth || !repeatsDescription(chips)) {
      return fit(laid)
    }
    const fitted = fit(laid.filter(chip => chip.name !== 'activity'))

    // The layout decides whether a row shows the description, and the fit whether the row keeps it, so the rule stands
    // here and not in `agentChips`. A row without the description holds neither text, so it is fit again as under a
    // layout that hides the description, where the activity is the one text of the task on the row.
    return fitted.some(chip => chip.name === 'description')
      ? fitted
      : fit(laid.filter(chip => chip.name !== 'description'))
  }
}

export function fitAgentRow(
  chips: readonly Chip[], line: LineLayout, glyphs: Readonly<Record<string, string>>, budget: number,
): Chip[] {
  return composeLine(chips, line, glyphs, budget, rowFit(chips, glyphs))
}

export function agentBody(chips: readonly Chip[], hasColor: boolean): string {
  return paintSgr(joinChips(chips), hasColor)
}
