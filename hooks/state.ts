import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { AgentFacts, EnvFacts, PlaceFacts, SessionFacts, UsageFacts } from '../types/index.d.ts'
import { isSame } from './json.ts'
import { EMPTY_USAGE } from './usage.ts'

export const EMPTY_SESSION: SessionFacts = {
  cacheCreation: null,
  cacheRead: null,
  cacheTtlMs: null,
  contextPercent: null,
  contextTokens: null,
  contextWindow: null,
  effort: null,
  input: null,
  lastStepAt: null,
  liveSession: null,
  liveWeek: null,
  model: null,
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

const EMPTY_AGENTS: AgentFacts = { levels: {}, places: {} }

const AGENTS = { plugin: 'statusline-mod', key: 'agents' } as const
const ENV = { plugin: 'statusline-mod', key: 'env' } as const
const NOW = { plugin: 'statusline-mod', key: 'now' } as const
const PLACE = { plugin: 'statusline-mod', key: 'place' } as const
const SESSION = { plugin: 'statusline-mod', key: 'session' } as const
const USAGE = { plugin: 'statusline-mod', key: 'usage' } as const

// The engine's module scan takes a state call only for an atom that the file of the call declares, so each read and
// write of the state goes through this file.
const agents = atom(AGENTS, EMPTY_AGENTS)
const env = atom(ENV, UNREAD_ENV)
const now = atom(NOW, 0)
const place = atom(PLACE, null)
const session = atom(SESSION, EMPTY_SESSION)
const usage = atom(USAGE, EMPTY_USAGE)

// Each write draws the band again, so a value that the state holds already is not written. A read that fails says
// nothing of the held value, and the write goes ahead.
async function isHeld<T>(held: Promise<T>, value: T): Promise<boolean> {
  return held.then(current => isSame(current, value), () => false)
}

export async function readAgents($: EngineInterface): Promise<AgentFacts> {
  return read($, agents)
}

export async function readEnv($: EngineInterface): Promise<EnvFacts> {
  return read($, env)
}

export async function readNow($: EngineInterface): Promise<number> {
  return read($, now)
}

export async function readPlace($: EngineInterface): Promise<PlaceFacts | null> {
  return read($, place)
}

export async function readSession($: EngineInterface): Promise<SessionFacts> {
  return read($, session)
}

export async function readUsage($: EngineInterface): Promise<UsageFacts> {
  return read($, usage)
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
