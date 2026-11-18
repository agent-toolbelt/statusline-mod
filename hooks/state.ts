import { atom } from 'claude-code'

import type { EnvFacts, SessionFacts } from '../types/index.d.ts'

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

export const env = atom({ plugin: 'statusline-mod', key: 'env' } as const, EMPTY_ENV)
export const now = atom({ plugin: 'statusline-mod', key: 'now' } as const, 0)
export const session = atom({ plugin: 'statusline-mod', key: 'session' } as const, EMPTY_SESSION)
