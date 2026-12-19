import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type {
  AgentFacts, EditorState, EnvFacts, Layout, PlaceFacts, SessionFacts, UsageFacts,
} from '../types/index.d.ts'
import { WIDEST } from './edits.ts'
import { isSame } from './json.ts'
import { DEFAULT_LAYOUT } from './layout.ts'
import { EMPTY_USAGE } from './usage.ts'

export const EMPTY_SESSION: SessionFacts = {
  cacheCreation: null,
  cacheRead: null,
  cacheTtlMs: null,
  compactWindow: null,
  contextPercent: null,
  contextTokens: null,
  contextWindow: null,
  effort: null,
  input: null,
  lastStepAt: null,
  liveSession: null,
  liveWeek: null,
  model: null,
  startedAt: null,
}

// What the band and the rows read while the state holds no environment: before the start work's write, or after one
// that failed. A band that draws then must show no fetched chip of a session that may be behind a gateway, so the
// endpoint reads as custom.
export const UNREAD_ENV: EnvFacts = {
  configPath: null,
  hasColor: true,
  hasTerminalLinks: false,
  home: null,
  isCustomEndpoint: true,
}

// What the band and the rows read before a read of the stored layout has landed: before the start's read, or after one
// that the store refused. A person can hide the account chip to keep the email off the screen, so the chip stays
// hidden until a layout that a read gave shows it.
const UNREAD_LAYOUT: Layout = {
  ...DEFAULT_LAYOUT,
  band: {
    ...DEFAULT_LAYOUT.band,
    lines: [
      DEFAULT_LAYOUT.band.lines[0],
      DEFAULT_LAYOUT.band.lines[1],
      { ...DEFAULT_LAYOUT.band.lines[2], hidden: ['usage_account'] },
    ],
  },
}

const EMPTY_AGENTS: AgentFacts = { levels: {}, places: {} }

const EMPTY_EDITOR: EditorState = { chip: null, fieldOpens: 0, isFieldOpen: false, line: 0, width: WIDEST }

const AGENTS = { plugin: 'statusline-mod', key: 'agents' } as const
const EDITOR = { plugin: 'statusline-mod', key: 'editor' } as const
const ENV = { plugin: 'statusline-mod', key: 'env' } as const
const LAYOUT = { plugin: 'statusline-mod', key: 'layout' } as const
const NOW = { plugin: 'statusline-mod', key: 'now' } as const
const PLACE = { plugin: 'statusline-mod', key: 'place' } as const
const SESSION = { plugin: 'statusline-mod', key: 'session' } as const
const USAGE = { plugin: 'statusline-mod', key: 'usage' } as const

// The engine's module scan takes a state call only for an atom that the file of the call declares, so each read and
// write of the state goes through this file.
const agents = atom(AGENTS, EMPTY_AGENTS)
const editor = atom(EDITOR, EMPTY_EDITOR)
const env = atom(ENV, UNREAD_ENV)
const layout = atom(LAYOUT, UNREAD_LAYOUT)
const now = atom(NOW, 0)
const place = atom(PLACE, null)
const session = atom(SESSION, EMPTY_SESSION)
const usage = atom(USAGE, EMPTY_USAGE)

export type Order = <T>(run: () => Promise<T>) => Promise<T>

// The acts of the editor and the reads of the stored layout run one at a time, so a press reads the selection that the
// press before it left, and a tick's read cannot write the layout from before an edit over the edit. A run that rejects
// rejects to its caller alone, and the next run still starts.
export function makeOrder(): Order {
  let settled: Promise<unknown> = Promise.resolve()

  return <T>(run: () => Promise<T>): Promise<T> => {
    const result = settled.then(run)
    settled = result.then(() => undefined, () => undefined)

    return result
  }
}

// Each write draws the band again, so a value that the state holds already is not written. A read that fails says
// nothing of the held value, and the write goes ahead.
async function isHeld<T>(held: Promise<T>, value: T): Promise<boolean> {
  return held.then(current => isSame(current, value), () => false)
}

export async function readAgents($: EngineInterface): Promise<AgentFacts> {
  return read($, agents)
}

export async function readEditor($: EngineInterface): Promise<EditorState> {
  return read($, editor)
}

export async function readEnv($: EngineInterface): Promise<EnvFacts> {
  return read($, env)
}

export async function readLayout($: EngineInterface): Promise<Layout> {
  return read($, layout)
}

export async function readNow($: EngineInterface): Promise<number> {
  return read($, now)
}

export async function readPlace($: EngineInterface): Promise<PlaceFacts | null> {
  return read($, place)
}

// The state of a session outlives a reload of the mod, so a value that an earlier version stored lacks each field
// added since, and the merge reads such a field as null.
export async function readSession($: EngineInterface): Promise<SessionFacts> {
  return { ...EMPTY_SESSION, ...(await read($, session)) }
}

export async function readUsage($: EngineInterface): Promise<UsageFacts> {
  return read($, usage)
}

export async function updateEditor(
  $: EngineInterface, change: (editor: EditorState) => EditorState,
): Promise<EditorState> {
  return update($, editor, change)
}

export async function updateSession($: EngineInterface, change: (facts: SessionFacts) => SessionFacts): Promise<void> {
  await update($, session, change)
}

export async function writeAgents($: EngineInterface, facts: AgentFacts): Promise<void> {
  if (!(await isHeld(read($, agents), facts))) {
    await $.state.set(AGENTS, facts)
  }
}

export async function writeEnv($: EngineInterface, facts: EnvFacts): Promise<void> {
  await $.state.set(ENV, facts)
}

export async function writeLayout($: EngineInterface, value: Layout): Promise<void> {
  if (!(await isHeld(read($, layout), value))) {
    await $.state.set(LAYOUT, value)
  }
}

export async function writeNow($: EngineInterface, time: number): Promise<void> {
  await $.state.set(NOW, time)
}

export async function writePlace($: EngineInterface, facts: PlaceFacts | null): Promise<void> {
  if (!(await isHeld(read($, place), facts))) {
    await $.state.set(PLACE, facts)
  }
}

export async function writeUsage($: EngineInterface, facts: UsageFacts): Promise<void> {
  if (!(await isHeld(read($, usage), facts))) {
    await $.state.set(USAGE, facts)
  }
}
