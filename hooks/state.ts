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

// The facts of an empty environment, until the start work has read the real one.
const EMPTY_ENV: EnvFacts = {
  configPath: null,
  hasColor: true,
  hasTerminalLinks: false,
  home: null,
  isCustomEndpoint: false,
}

const EMPTY_AGENTS: AgentFacts = { levels: {}, places: {} }

// The engine's module scan takes a state call only for an atom that the file of the call declares, so each read and
// write of the state goes through this file.
const agents = atom({ plugin: 'statusline-mod', key: 'agents' } as const, EMPTY_AGENTS)
const env = atom({ plugin: 'statusline-mod', key: 'env' } as const, EMPTY_ENV)
const now = atom({ plugin: 'statusline-mod', key: 'now' } as const, 0)
const place = atom({ plugin: 'statusline-mod', key: 'place' } as const, null)
const session = atom({ plugin: 'statusline-mod', key: 'session' } as const, EMPTY_SESSION)
const usage = atom({ plugin: 'statusline-mod', key: 'usage' } as const, EMPTY_USAGE)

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
  await update($, agents, () => facts)
}

export async function writeEnv($: EngineInterface, facts: EnvFacts): Promise<void> {
  await update($, env, () => facts)
}

export async function writeNow($: EngineInterface, time: number): Promise<void> {
  await update($, now, () => time)
}

export async function writePlace($: EngineInterface, facts: PlaceFacts | null): Promise<void> {
  await update($, place, () => facts)
}

export async function writeUsage($: EngineInterface, facts: UsageFacts): Promise<void> {
  await update($, usage, () => facts)
}
