export type Credential = 'api-key' | 'bearer' | 'none'
export type GitCommit = { hash: string; time: number }   // the short hash, and the committer's time in milliseconds
export type GitState = 'cherry-pick' | 'conflict' | 'merge' | 'rebase' | 'revert'
export type LiveWindow = { percent: number; resetsAt: number | null }

export type SessionFacts = {
  cacheCreation: number | null
  cacheRead: number | null
  cacheTtlMs: number | null
  compactWindow: number | null    // the window at which the client compacts, null while the mod holds none
  contextPercent: number | null
  contextTokens: number | null
  contextWindow: number | null
  effort: string | null
  input: number | null
  lastStepAt: number | null       // the start of the last request of the main loop
  liveSession: LiveWindow | null
  liveWeek: LiveWindow | null
  model: string | null
  startedAt: number | null        // when the session began, as the client counts it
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
  commit: GitCommit | null        // the last commit, null while no layout shows `git_commit` and where git names none
  commonDir: string | null
  filesAdded: number
  filesChanged: number
  filesRemoved: number
  isLinkedWorktree: boolean
  isOnDefaultBranch: boolean
  linesAdded: number              // the lines of `git_lines`, 0 while no layout shows the chip
  linesRemoved: number
  repoName: string | null
  stash: number
  state: GitState | null
  subfolder: string | null        // the path below the top of the working tree, null at the top
  webUrl: string | null
}

export type RemoteLink = { name: string; webUrl: string }
export type KeptPlace = { branch: string; repoName: string | null }
export type PlaceFacts =
  | { cwd: string; git: GitFacts | null; isMissing: false; link: RemoteLink | null }
  | { cwd: string; isMissing: true; kept: KeptPlace | null; link: RemoteLink | null }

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
export type ProfileState = {
  backoffMs: number | null
  failure: number | null          // the status of the last failed answer, 0 where no answer came
  fetchedAt: number | null
  nextAt: number | null
  plan: string | null
  tier: string | null
}
export type UsageRecord = {
  backoffMs: number | null
  body: UsageBody | null
  failure: number | null          // as in ProfileState
  fetchedAt: number | null
  nextAt: number | null
}
export type UsageFacts = {
  credential: Credential
  generation: number              // raised with each start over and each good profile answer
  profile: ProfileState
  usage: UsageRecord | null
}

export type LineLayout = {
  chips: string[]                 // the chips of the line by name, in the order of the line
  drop: string[]                  // the chips that the fit takes out, the first to leave first
  glyph: string                   // the glyph at the start of the line, empty for none
  hidden: string[]                // the chips of the line that are not drawn
}

export type Layout = {
  band: { glyphs: Record<string, string>; lines: [LineLayout, LineLayout, LineLayout] }
  rows: { glyphs: Record<string, string>; subagent: LineLayout; teammate: LineLayout }
}

export type EditorState = {
  chip: string | null   // the selected chip of the line, null for the line itself
  fieldOpens: number    // the opens of the glyph field so far, which key each field anew
  isFieldOpen: boolean
  line: number          // 0 to 2 a line of the band from the top, 3 the row of a subagent, 4 the row of a teammate
  width: number         // the sample width in cells
}

declare module 'claude-code' {
  interface PluginState {
    'statusline-mod': {
      agents: AgentFacts
      editor: EditorState
      env: EnvFacts
      layout: Layout
      now: number
      place: PlaceFacts | null
      session: SessionFacts
      usage: UsageFacts
    }
  }
}
