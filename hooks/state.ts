import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { AgentFacts, EnvFacts, PlaceFacts, SessionFacts, UsageFacts } from '../types/index.d.ts'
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

// The facts until the start work has written the real ones. A usage round that runs before that write, or after one
// that failed, must not take a gateway session for one on the stock API, so the endpoint reads as custom.
const UNREAD_ENV: EnvFacts = {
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
  await $.state.set(AGENTS, facts)
}

export async function writeEnv($: EngineInterface, facts: EnvFacts): Promise<void> {
  await $.state.set(ENV, facts)
}

export async function writeNow($: EngineInterface, time: number): Promise<void> {
  await $.state.set(NOW, time)
}

export async function writePlace($: EngineInterface, facts: PlaceFacts | null): Promise<void> {
  await $.state.set(PLACE, facts)
}

export async function writeUsage($: EngineInterface, facts: UsageFacts): Promise<void> {
  await $.state.set(USAGE, facts)
}
