export type Credential = 'api-key' | 'bearer' | 'none'
export type GitState = 'cherry-pick' | 'conflict' | 'merge' | 'rebase' | 'revert'
export type LiveWindow = { percent: number; resetsAt: number | null }

export type SessionFacts = {
  cacheCreation: number | null
  cacheRead: number | null
  cacheTtlMs: number | null
  contextPercent: number | null
  contextTokens: number | null
  contextWindow: number | null
  effort: string | null
  input: number | null
  lastStepAt: number | null       // the start of the last request of the main loop
  liveSession: LiveWindow | null
  liveWeek: LiveWindow | null
  model: string | null
}

export type EnvFacts = {
  configPath: string | null
  hasColor: boolean
  hasTerminalLinks: boolean
  home: string | null
  isCustomEndpoint: boolean
}

export type GitFacts = {
  ahead: number
  behind: number
  branch: string | null
  commonDir: string | null
  filesAdded: number
  filesChanged: number
  filesRemoved: number
  isLinkedWorktree: boolean
  isOnDefaultBranch: boolean
  repoName: string | null
  stash: number
  state: GitState | null
  webUrl: string | null
}

export type RemoteLink = { name: string; webUrl: string }
export type PlaceFacts = { cwd: string; git: GitFacts | null; isMissing: boolean; link: RemoteLink | null }

export type AgentPlace = { branch: string; commonDir: string; isOnDefaultBranch: boolean; repoName: string }
export type AgentFacts = { levels: Record<string, number>; places: Record<string, AgentPlace | null> }

export type FetchedWindow = { percent: number; resetsAt: number | null }
export type FetchedSpend = { limitCents: number | null; percent: number | null; usedCents: number | null }
export type UsageBody = {
  fable: FetchedWindow | null
  isSpendOff: boolean
  session: FetchedWindow | null
  spend: FetchedSpend | null
  week: FetchedWindow | null
}
export type Identity = { email: string | null; key: string | null; plan: string | null; tier: string | null }
export type ProfileState = {
  backoffMs: number | null
  fetchedAt: number | null
  identity: Identity | null
  nextAt: number | null
}
export type UsageRecord = {
  backoffMs: number | null
  body: UsageBody | null
  fetchedAt: number | null
  nextAt: number | null
}
export type UsageFacts = {
  credential: Credential
  loginId: string | null          // the account id of the client's config file, a change detector alone
  profile: ProfileState
  usage: UsageRecord | null
}

declare module 'claude-code' {
  interface PluginState {
    'statusline-mod': {
      agents: AgentFacts
      env: EnvFacts
      now: number
      place: PlaceFacts | null
      session: SessionFacts
      usage: UsageFacts
    }
  }
}
