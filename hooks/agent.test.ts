import { expect, test } from 'claude-code/testing'

import type { AgentPlace, GitFacts, PlaceFacts } from '../types/index.d.ts'
import type { AgentLocation, AgentRow } from './agent.ts'
import { agentBody, agentChips, agentLevels, fitAgentRow, resolveLocation, rowBudget } from './agent.ts'
import type { Chip } from './palette.ts'

const NOW = 24000

function row(known: Partial<AgentRow>): AgentRow {
  return {
    contextWindowSize: null,
    cwd: null,
    description: '',
    effort: null,
    label: null,
    model: null,
    name: null,
    startTime: null,
    tokenCount: null,
    type: '',
    ...known,
  }
}

// 98 cells wide, with an activity of 40.
const FULL = row({
  contextWindowSize: 200000,
  effort: 'high',
  label: 'Reading the source tree and its callers.',
  model: 'claude-sonnet-5',
  startTime: 1000,
  tokenCount: 82000,
  type: 'Explore',
})

function textOf(chips: readonly Chip[], name: string): string | undefined {
  return chips.find(chip => chip.name === name)?.spans.map(part => part.text).join('')
}

function names(chips: readonly Chip[]): string[] {
  return chips.map(chip => chip.name)
}

function gitFacts(known: Partial<GitFacts>): GitFacts {
  return {
    ahead: 0,
    behind: 0,
    branch: null,
    commonDir: null,
    filesAdded: 0,
    filesChanged: 0,
    filesRemoved: 0,
    isLinkedWorktree: false,
    isOnDefaultBranch: false,
    repoName: null,
    stash: 0,
    state: null,
    webUrl: null,
    ...known,
  }
}

const SESSION: PlaceFacts = {
  cwd: '/w/app',
  git: gitFacts({ branch: 'feat/x', commonDir: '/w/app/.git', repoName: 'app' }),
  isMissing: false,
  remote: null,
}

function place(known: Partial<AgentPlace>): AgentPlace {
  return { branch: 'feat/x', commonDir: '/w/app/.git', isOnDefaultBranch: false, repoName: 'app-tree', ...known }
}

// A row with no fact beside its type holds the name and the location alone.
function locationChips(cwd: string, agentPlace: AgentPlace | null | undefined): (string | undefined)[] {
  const agent = row({ cwd, type: 'Explore' })
  const chips = agentChips(agent, resolveLocation(agent, agentPlace, SESSION), NOW)

  return chips.slice(1).map(chip => textOf([chip], chip.name))
}

test('the name falls back to the type, then to the description', () => {
  const described = { description: 'Find callers' }
  expect(textOf(agentChips(row({ ...described, name: 'reviewer', type: 'Explore' }), null, NOW), 'name'))
    .toBe('reviewer')
  expect(textOf(agentChips(row({ ...described, type: 'Explore' }), null, NOW), 'name')).toBe('Explore')
  expect(textOf(agentChips(row({ ...described, type: '' }), null, NOW), 'name')).toBe('Find callers')
})

test('an activity that repeats the name is absent', () => {
  expect(names(agentChips(row({ label: 'Explore', type: 'Explore' }), null, NOW))).toEqual(['name'])
  expect(textOf(agentChips(row({ label: 'List repo files', type: 'Explore' }), null, NOW), 'activity'))
    .toBe('List repo files')
})

test('the activity shrinks before a chip drops, and leaves below six cells', () => {
  const chips = agentChips(FULL, null, NOW)
  expect(agentBody(fitAgentRow(chips, 98), false))
    .toBe('Explore │ Reading the source tree and its callers. │ 82K/200K (41%) │ 23s │ claude-sonnet-5 │ high')

  const shrunk = fitAgentRow(chips, 88)
  expect(names(shrunk)).toEqual(['name', 'activity', 'context_tokens', 'elapsed', 'model', 'effort'])
  expect(textOf(shrunk, 'activity')).toBe('Reading the source tree and i…')
  expect(textOf(fitAgentRow(chips, 65), 'activity')).toBe('Readin…')
  expect(names(fitAgentRow(chips, 64))).toEqual(['name', 'context_tokens', 'elapsed', 'model', 'effort'])
})

test('a row with no activity drops its metrics in order', () => {
  // 55 cells without the activity.
  expect(names(fitAgentRow(agentChips({ ...FULL, label: null }, null, NOW), 54)))
    .toEqual(['name', 'context_tokens', 'elapsed', 'model'])
})

test('the location never drops and shrinks before the name', () => {
  const location: AgentLocation = { isOnDefaultBranch: false, kind: 'branch', text: 'myrepo/fix-1' }
  const chips = agentChips(row({ name: 'Explore' }), location, 0)

  expect(agentBody(fitAgentRow(chips, 20), false)).toBe('Explore │ ⎇ myrepo/…')
  expect(agentBody(fitAgentRow(chips, 200), false)).toBe('Explore │ ⎇ myrepo/fix-1')
})

test('a chip that its floor holds whole gets no ellipsis', () => {
  const chips = agentChips(row({ name: 'Explore' }), { kind: 'cwd', text: 'a' }, 0)

  expect(agentBody(fitAgentRow(chips, 10), false)).toBe('Exp… │ ⌂ a')
})

test('an agent in the session\'s place shows no location', () => {
  expect(locationChips('/w/app', place({ branch: 'feat/y' }))).toEqual([])
  expect(locationChips('/w/app-tree', place({}))).toEqual([])
  expect(locationChips('/w/app-tree', place({ branch: 'feat/y' }))).toEqual(['⎇ app/feat/y'])
  expect(locationChips('/w/folder', null)).toEqual(['⌂ folder'])
  expect(locationChips('/w/folder', undefined)).toEqual([])
})

test('a token count above the window is held, and no window hides the chip', () => {
  expect(textOf(agentChips(row({ contextWindowSize: 200000, tokenCount: 900000 }), null, 0), 'context_tokens'))
    .toBe('200K/200K (100%)')
  expect(textOf(agentChips(row({ tokenCount: 5000 }), null, 0), 'context_tokens')).toBeUndefined()
  expect(textOf(agentChips(row({ contextWindowSize: 0, tokenCount: 5000 }), null, 0), 'context_tokens'))
    .toBeUndefined()
})

test('a start time ahead of the clock hides the elapsed time', () => {
  expect(textOf(agentChips(row({ startTime: NOW + 1000, type: 'Explore' }), null, NOW), 'elapsed')).toBeUndefined()
})

test('a nested row has two cells less per level', () => {
  expect(rowBudget(144, 0)).toBe(144)
  expect(rowBudget(144, 2)).toBe(140)
  expect(rowBudget(5, 0)).toBe(80)
  expect(rowBudget(100000, 0)).toBe(80)
  expect(agentLevels([{ id: 'a' }, { id: 'b', parentId: 'a' }, { id: 'c', parentId: 'b' }, { id: 'd', parentId: 'x' }]))
    .toEqual({ a: 0, b: 1, c: 2, d: 1 })
})
