import { expect, test } from 'claude-code/testing'

import type { AgentPlace, GitFacts, Layout, LineLayout, PlaceFacts } from '../types/index.d.ts'
import type { AgentRow } from './agent.ts'
import { agentBody, agentChips, agentLevels, fitAgentRow, resolveLocation, rowBudget } from './agent.ts'
import { DEFAULT_LAYOUT, LAYOUT_KEY } from './layout.ts'
import type { Chip } from './palette.ts'
import { span } from './palette.ts'
import type { HostOptions } from './testing.ts'
import { agentInfo, fakeHost, locationReads, rowBody, startSession } from './testing.ts'

const NOW = 24000

// A start ahead of the clock keeps the elapsed time out of each row that sets none.
function row(known: Partial<AgentRow>): AgentRow {
  return {
    contextWindowSize: null,
    cwd: '',
    description: '',
    effort: null,
    label: '',
    model: null,
    name: null,
    startTime: NOW + 1000,
    status: 'running',
    tokenCount: 0,
    type: '',
    ...known,
  }
}

// 123 cells wide, with a type of 7 and an activity of 40.
const FULL = row({
  contextWindowSize: 200000,
  description: 'Find callers',
  effort: 'high',
  label: 'Reading the source tree and its callers.',
  model: 'claude-sonnet-5',
  startTime: 1000,
  tokenCount: 82000,
  type: 'Explore',
})

const SUBAGENT = DEFAULT_LAYOUT.rows.subagent
const GLYPHS = DEFAULT_LAYOUT.rows.glyphs

function subagent(known: Partial<LineLayout>): LineLayout {
  return { ...SUBAGENT, ...known }
}

function rowLayout(rows: Partial<Layout['rows']>): Layout {
  return { ...DEFAULT_LAYOUT, rows: { ...DEFAULT_LAYOUT.rows, ...rows } }
}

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
    commit: null,
    commonDir: null,
    filesAdded: 0,
    filesChanged: 0,
    filesRemoved: 0,
    isLinkedWorktree: false,
    isOnDefaultBranch: false,
    linesAdded: 0,
    linesRemoved: 0,
    repoName: null,
    stash: 0,
    state: null,
    subfolder: null,
    webUrl: null,
    ...known,
  }
}

const SESSION: PlaceFacts = {
  cwd: '/w/app',
  git: gitFacts({ branch: 'feat/x', commonDir: '/w/app/.git', repoName: 'app' }),
  isMissing: false,
  link: null,
}

function place(known: Partial<AgentPlace>): AgentPlace {
  return { branch: 'feat/x', commonDir: '/w/app/.git', isOnDefaultBranch: false, repoName: 'app-tree', ...known }
}

// A row with no fact beside its type and its status holds the type, the location and the status alone. It is drawn
// with the default layout, which gives the place its glyph.
function locationChips(cwd: string, agentPlace: AgentPlace | null | undefined): (string | undefined)[] {
  const agent = row({ cwd, type: 'Explore' })
  const location = resolveLocation(agent, agentPlace, SESSION)
  const chips = fitAgentRow(agentChips(agent, location, NOW), SUBAGENT, GLYPHS, Infinity)

  return chips.slice(1).map(chip => textOf([chip], chip.name))
}

test('the description names a row with no name, and the type has a chip of its own', () => {
  const described = { description: 'Find callers', type: 'Explore' }
  expect(textOf(agentChips(row({ ...described, name: 'reviewer' }), null, NOW), 'name')).toBe('reviewer')

  const unnamed = agentChips(row(described), null, NOW)
  expect(textOf(unnamed, 'name')).toBe('Find callers')
  expect(textOf(unnamed, 'type')).toBe('Explore')
})

test('an activity that repeats the name is absent', () => {
  const described = { description: 'List repo files' }
  expect(names(agentChips(row({ ...described, label: 'List repo files' }), null, NOW))).toEqual(['name', 'status'])
  expect(textOf(agentChips(row({ ...described, label: 'Reading main.ts' }), null, NOW), 'activity'))
    .toBe('Reading main.ts')
})

test('the activity is left out of a row whose description reads the same', () => {
  const repeated = row({ description: 'Check the parser', label: 'Check the parser', name: 'reviewer' })
  const chips = agentChips(repeated, null, NOW)
  const shown = subagent({ hidden: [] })
  expect(names(fitAgentRow(chips, shown, { ...GLYPHS, activity: '@' }, Infinity)))
    .toEqual(['name', 'status', 'description'])

  const summarized = agentChips({ ...repeated, label: 'Reading main.ts' }, null, NOW)
  expect(names(fitAgentRow(summarized, shown, GLYPHS, Infinity)))
    .toEqual(['name', 'status', 'activity', 'description'])

  // The row of the name, the status and the description is 37 cells wide. With the activity first in `drop`, a fit
  // that started again from the whole row of 56 cells would take the activity out whole.
  const narrow = fitAgentRow(chips, subagent({ drop: ['activity', 'description'], hidden: [] }), GLYPHS, 36)
  expect(names(narrow)).toEqual(['name', 'status', 'activity'])
  expect(textOf(narrow, 'activity')).toBe('Check the pars…')
})

test('a chip that drops ahead of the description stays out of a row that hides the activity', () => {
  const repeated = row({ description: 'Check the parser', label: 'Check the parser', name: 'reviewer' })
  const line = subagent({ drop: ['status', 'description'], hidden: ['activity'] })

  // The row is 37 cells wide, and 27 without the status.
  expect(names(fitAgentRow(agentChips(repeated, null, NOW), line, GLYPHS, 26))).toEqual(['name'])
})

test('the type leaves before the activity loses a cell', () => {
  const chips = agentChips(FULL, null, NOW)
  expect(agentBody(fitAgentRow(chips, SUBAGENT, GLYPHS, 123), false)).toBe(
    'Find callers │ Explore │ running │ Reading the source tree and its callers. │ ' +
      '82K/200K (41%) │ 23s │ claude-sonnet-5 │ high',
  )
  expect(agentBody(fitAgentRow(chips, SUBAGENT, GLYPHS, 122), false)).toBe(
    'Find callers │ running │ Reading the source tree and its callers. │ ' +
      '82K/200K (41%) │ 23s │ claude-sonnet-5 │ high',
  )
})

test('the activity shrinks before a metric drops, and leaves below six cells', () => {
  const chips = agentChips(FULL, null, NOW)
  // 113 cells without the type.
  const shrunk = fitAgentRow(chips, SUBAGENT, GLYPHS, 103)
  expect(names(shrunk)).toEqual(['name', 'status', 'activity', 'context_tokens', 'elapsed', 'model', 'effort'])
  expect(textOf(shrunk, 'activity')).toBe('Reading the source tree and i…')
  expect(textOf(fitAgentRow(chips, SUBAGENT, GLYPHS, 80), 'activity')).toBe('Readin…')
  expect(names(fitAgentRow(chips, SUBAGENT, GLYPHS, 79)))
    .toEqual(['name', 'status', 'context_tokens', 'elapsed', 'model', 'effort'])
})

test('a row with no activity drops its metrics in order', () => {
  // 70 cells without the type and the activity.
  expect(names(fitAgentRow(agentChips({ ...FULL, label: '' }, null, NOW), SUBAGENT, GLYPHS, 69)))
    .toEqual(['name', 'status', 'context_tokens', 'model', 'effort'])
})

test('the folder leaves before a metric drops', () => {
  // 81 cells without the type and the activity.
  const chips = agentChips({ ...FULL, label: '' }, { kind: 'cwd', text: 'folder' }, NOW)

  expect(names(fitAgentRow(chips, SUBAGENT, GLYPHS, 80)))
    .toEqual(['name', 'status', 'context_tokens', 'elapsed', 'model', 'effort'])
})

test('the branch leaves before a metric drops', () => {
  // 87 cells without the type and the activity.
  const chips = agentChips(
    { ...FULL, label: '' }, { branch: 'fix-1', isOnDefaultBranch: false, kind: 'branch', repo: 'myrepo' }, NOW,
  )

  expect(names(fitAgentRow(chips, SUBAGENT, GLYPHS, 86)))
    .toEqual(['name', 'status', 'context_tokens', 'elapsed', 'model', 'effort'])
})

test('the status leaves behind each figure and before the name is cut', () => {
  const chips = agentChips(FULL, null, NOW)

  expect(agentBody(fitAgentRow(chips, SUBAGENT, GLYPHS, 22), false)).toBe('Find callers │ running')
  expect(agentBody(fitAgentRow(chips, SUBAGENT, GLYPHS, 21), false)).toBe('Find callers')
})

test('the activity is cut at its turn in the order of the drops', () => {
  const chips = agentChips(FULL, null, NOW)
  const elapsedFirst = fitAgentRow(chips, subagent({
    drop: ['elapsed', 'type', 'activity', 'branch', 'cwd', 'effort', 'model', 'context_tokens', 'status'],
  }), GLYPHS, 122)
  expect(names(elapsedFirst)).toEqual(['name', 'type', 'status', 'activity', 'context_tokens', 'model', 'effort'])
  expect(textOf(elapsedFirst, 'activity')).toBe('Reading the source tree and its callers.')

  const activityFirst = fitAgentRow(chips, subagent({
    drop: ['activity', 'elapsed', 'type', 'branch', 'cwd', 'effort', 'model', 'context_tokens', 'status'],
  }), GLYPHS, 122)
  expect(names(activityFirst))
    .toEqual(['name', 'type', 'status', 'activity', 'context_tokens', 'elapsed', 'model', 'effort'])
  expect(textOf(activityFirst, 'activity')).toBe('Reading the source tree and its caller…')
})

test('a row starts with its line glyph, whose cells count against the width', () => {
  const chips = agentChips(FULL, null, NOW)
  const line = subagent({ glyph: '»' })

  expect(agentBody(fitAgentRow(chips, line, GLYPHS, 125), false)).toBe(
    '» Find callers │ Explore │ running │ Reading the source tree and its callers. │ ' +
      '82K/200K (41%) │ 23s │ claude-sonnet-5 │ high',
  )
  expect(agentBody(fitAgentRow(chips, line, GLYPHS, 124), false)).toBe(
    '» Find callers │ running │ Reading the source tree and its callers. │ ' +
      '82K/200K (41%) │ 23s │ claude-sonnet-5 │ high',
  )
})

test('a cut name keeps its glyph and its color', () => {
  const chips = fitAgentRow(agentChips(FULL, null, NOW), SUBAGENT, { ...GLYPHS, name: '@' }, 10)

  expect(chips).toEqual([{ name: 'name', spans: [span('@ ', 'comment'), span('Find ca…', 'white')] }])
})

test('the floor of a cut activity counts its text alone', () => {
  const chips = agentChips(FULL, null, NOW)
  const glyphs = { ...GLYPHS, activity: '@' }

  expect(textOf(fitAgentRow(chips, SUBAGENT, glyphs, 82), 'activity')).toBe('@ Readin…')
  expect(names(fitAgentRow(chips, SUBAGENT, glyphs, 81)))
    .toEqual(['name', 'status', 'context_tokens', 'elapsed', 'model', 'effort'])
})

test('an agent in the session\'s place shows no location', () => {
  expect(locationChips('/w/app', place({ branch: 'feat/y' }))).toEqual(['running'])
  expect(locationChips('/w/app-tree', place({}))).toEqual(['running'])
  expect(locationChips('/w/app-tree', place({ branch: 'feat/y' }))).toEqual(['⎇ app/feat/y', 'running'])
  expect(locationChips('/w/folder', null)).toEqual(['⌂ folder', 'running'])
  expect(locationChips('/w/folder', undefined)).toEqual(['running'])
})

test('a folder chip names the last part of a Windows path', () => {
  expect(locationChips('C:\\work\\jobs', null)).toEqual(['⌂ jobs', 'running'])
})

test('a token count above the window is held, and no window hides the chip', () => {
  expect(textOf(agentChips(row({ contextWindowSize: 200000, tokenCount: 900000 }), null, 0), 'context_tokens'))
    .toBe('200K/200K (100%)')
  expect(textOf(agentChips(row({ tokenCount: 5000 }), null, 0), 'context_tokens')).toBeUndefined()
  expect(textOf(agentChips(row({ contextWindowSize: 0, tokenCount: 5000 }), null, 0), 'context_tokens'))
    .toBeUndefined()
})

test('a start time ahead of the clock hides the elapsed time', () => {
  expect(textOf(agentChips(row({ startTime: NOW, type: 'Explore' }), null, NOW), 'elapsed')).toBe('0s')
  expect(textOf(agentChips(row({ startTime: NOW + 1, type: 'Explore' }), null, NOW), 'elapsed')).toBeUndefined()
})

test('a nested row has two cells less per level', () => {
  expect(rowBudget(144, 0)).toBe(144)
  expect(rowBudget(144, 2)).toBe(140)
  expect(rowBudget(9, 0)).toBe(80)
  expect(rowBudget(10, 0)).toBe(10)
  expect(rowBudget(4000, 0)).toBe(4000)
  expect(rowBudget(4001, 0)).toBe(80)
  expect(agentLevels([{ id: 'a' }, { id: 'b', parentId: 'a' }, { id: 'c', parentId: 'b' }, { id: 'd', parentId: 'x' }]))
    .toEqual({ a: 0, b: 1, c: 2, d: 1 })
})

const PLAIN = { env: { NO_COLOR: '1' } }

// Each location read gives the same answer, so each directory is a repository named after its own folder.
const ELSEWHERE: HostOptions = { ...PLAIN, cwd: '/w/app', git: { head: 'feat/y\n.git\n' } }

const START = { agent_id: 'a1', agent_type: 'Explore' }

const TEAMMATE = { kind: 'in_process_teammate', name: 'reviewer' } as const

test('a teammate\'s row takes the mod\'s chips', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)

  expect(await rowBody($, host, TEAMMATE)).toContain('reviewer')
})

test('a row stays the engine\'s with the agent rows off', { options: { agent_rows: false } }, async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)

  expect(await rowBody($, host, TEAMMATE)).toBeUndefined()
  expect(await rowBody($, host)).toBeUndefined()
})

test('a row that the fit leaves with no chip is the engine\'s row, never an empty body', async ($, on) => {
  const host = fakeHost(on, PLAIN)
  const hidden = ['activity', 'branch', 'cwd', 'effort', 'elapsed', 'model', 'name', 'status', 'type']
  host.store.set(LAYOUT_KEY, rowLayout({ subagent: subagent({ hidden }) }))
  await startSession($, host)
  const tokens = { contextWindowSize: 200000, tokenCount: 9000 }

  expect(await rowBody($, host, { ...tokens, columns: 144 })).toBe('9K/200K (5%)')
  expect(await rowBody($, host, { ...tokens, columns: 10 })).toBeUndefined()
})

test('a teammate\'s row and a subagent\'s row read a layout each', async ($, on) => {
  const host = fakeHost(on, PLAIN)
  host.store.set(LAYOUT_KEY, rowLayout({ teammate: { ...DEFAULT_LAYOUT.rows.teammate, hidden: ['type'] } }))
  await startSession($, host)

  expect(await rowBody($, host, { ...TEAMMATE, type: 'teammate' })).not.toContain('teammate')
  expect(await rowBody($, host)).toContain('Explore')
})

test('the name stays on a row whose order of drops names it', async ($, on) => {
  const host = fakeHost(on, PLAIN)
  host.store.set(LAYOUT_KEY, rowLayout({ subagent: subagent({ drop: ['name', ...SUBAGENT.drop] }) }))
  await startSession($, host)

  expect(await rowBody($, host, { columns: 10 })).toBe('List repo…')
})

test('the body holds no escape code without color', async ($, on) => {
  const host = fakeHost(on, PLAIN)
  await startSession($, host)
  const body = await rowBody($, host)

  expect(body).toContain('Explore')
  expect(body).not.toContain('\u{1b}')
})

test('the body holds 24-bit color in an empty environment', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)

  expect(await rowBody($, host)).toContain('\u{1b}[38;2;')
})

test('the elapsed time reads the clock at each ask', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  // Short of a tick, so the clock runs ahead of the tick's last write.
  await host.clock.advance(5000)

  expect(await rowBody($, host, { startTime: host.clock.now() - 65000 })).toContain('1m05s')
})

test('the agents\' places follow the agent list', async ($, on) => {
  const host = fakeHost(on, {
    ...ELSEWHERE,
    agents: [
      agentInfo({ cwd: '/w/other', id: 'a1' }),
      agentInfo({ cwd: '/w/other', id: 'a2' }),
      agentInfo({ cwd: '/w/app', id: 'a3' }),
    ],
  })
  await startSession($, host)
  await host.clock.advance(10000)
  expect(locationReads(host)).toEqual(['/w/other'])
  expect(await rowBody($, host, { cwd: '/w/other' })).toContain('⎇ other/feat/y')

  host.agents = []
  await host.clock.advance(10000)
  expect(await rowBody($, host, { cwd: '/w/other' })).not.toContain('⎇')
})

test('no agent\'s directory is read with the agent rows off', { options: { agent_rows: false } }, async ($, on) => {
  const host = fakeHost(on, { ...ELSEWHERE, agents: [agentInfo({ cwd: '/w/other' })] })
  await startSession($, host)
  await host.clock.advance(10000)
  await $.classic.SubagentStart(START)
  await host.clock.settle()

  expect(locationReads(host)).toEqual([])
})

test('a start during a read gives one more read', async ($, on) => {
  const host = fakeHost(on, { ...ELSEWHERE, agents: [agentInfo({ cwd: '/w/other' })] })
  await startSession($, host)
  host.runDelayMs = 1000
  // The first start begins a read that waits on git, and the two after it arrive while it waits.
  await $.classic.SubagentStart(START)
  host.agents.push(agentInfo({ cwd: '/w/second', id: 'a2' }))
  await $.classic.SubagentStart({ ...START, agent_id: 'a2' })
  host.agents.push(agentInfo({ cwd: '/w/third', id: 'a3' }))
  await $.classic.SubagentStart({ ...START, agent_id: 'a3' })
  await host.clock.advance(1000)
  await host.clock.advance(1000)

  expect(host.listReads).toBe(2)
  expect(await rowBody($, host, { cwd: '/w/third', id: 'a3' })).toContain('⎇ third/feat/y')
})

test('a read that finds the same agents writes no agents', async ($, on) => {
  const host = fakeHost(on, { ...ELSEWHERE, agents: [agentInfo({ cwd: '/w/other' })] })
  let writes = 0
  on('state.set', (_, e, next) => {
    if (e.key === 'agents') {
      writes += 1
    }
    return next(e)
  })
  await startSession($, host)
  await host.clock.advance(20000)

  expect(host.listReads).toBe(2)
  expect(writes).toBe(1)
})

test('a nested row is fit to its level in the agent list', async ($, on) => {
  const host = fakeHost(on, {
    ...ELSEWHERE,
    agents: [
      agentInfo({ id: 'a1' }),
      agentInfo({ id: 'a2', parentId: 'a1' }),
      agentInfo({ id: 'a3', parentId: 'a2' }),
    ],
  })
  host.store.set(LAYOUT_KEY, rowLayout({ subagent: subagent({ hidden: ['elapsed', 'status', 'type'] }) }))
  await startSession($, host)
  await host.clock.advance(10000)

  // 33 cells hold the name and the activity whole.
  const sized = { columns: 33, label: 'Reading main.ts' }
  expect(await rowBody($, host, { ...sized, id: 'a8' })).toBe('List repo files │ Reading main.ts')
  expect(await rowBody($, host, { ...sized, id: 'a3', parentId: 'a2' })).toBe('List repo files │ Reading ma…')
  expect(await rowBody($, host, { ...sized, id: 'a9', parentId: 'a3' })).toBe('List repo files │ Reading main…')
})

test('an agent with no effort of its own shows the effort of its last request', async ($, on) => {
  const host = fakeHost(on, PLAIN)
  await startSession($, host)
  const lastRequest = { at: host.clock.now(), effort: 'high' as const, model: 'claude-sonnet-5' }

  expect(await rowBody($, host, { lastRequest })).toContain('high')
  expect(await rowBody($, host, { effort: 'low', lastRequest })).not.toContain('high')
})
