import type { PlaceFacts, SessionFacts } from '../types/index.d.ts'
import type { AgentRow } from './agent.ts'
import { agentChips } from './agent.ts'
import { placeChips, sessionChips, usageChips } from './lines.ts'
import type { Chip } from './palette.ts'
import type { UsageView } from './usage.ts'

// The chip editor draws these facts in place of the session's, so a chip that has no fact at the moment still shows.
// They give the examples of the chip tables of docs/reference.md.

const MINUTE = 60000
const DAY = 1440 * MINUTE
const SAMPLE_NOW = Date.UTC(2026, 0, 21, 9)
const HOME = '/home/user'
const DIRECTORY = '/home/user/projects/app'
const STARTED_AT = SAMPLE_NOW - 130 * MINUTE

const SESSION: SessionFacts = {
  cacheCreation: 2000,
  cacheRead: 97000,
  cacheTtlMs: 5 * MINUTE,
  compactWindow: 1000000,
  contextPercent: 41,
  contextTokens: 412000,
  contextWindow: 1000000,
  effort: 'high',
  input: 1000,
  lastStepAt: SAMPLE_NOW - 192000,
  liveSession: null,
  liveWeek: null,
  model: 'claude-fable-5-2',
  startedAt: STARTED_AT,
}

const PLACE: PlaceFacts = {
  cwd: DIRECTORY,
  git: {
    ahead: 1,
    behind: 2,
    branch: 'feat/x',
    commit: { hash: 'a1b2c3d', time: STARTED_AT },
    commonDir: `${DIRECTORY}/.git`,
    filesAdded: 2,
    filesChanged: 3,
    filesRemoved: 1,
    isLinkedWorktree: true,
    isOnDefaultBranch: false,
    linesAdded: 120,
    linesRemoved: 30,
    repoName: 'app',
    stash: 1,
    state: 'rebase',
    subfolder: 'hooks/',
    webUrl: null,
  },
  isMissing: false,
  link: null,
}

const USAGE: UsageView = {
  email: 'user@example.com',
  fable: { isStale: false, percent: 40, resetsAt: SAMPLE_NOW + 3 * DAY },
  failure: { route: 'usage', status: 403 },
  plan: 'Max 20x',
  session: { isStale: false, percent: 23, resetsAt: SAMPLE_NOW + 130 * MINUTE },
  spend: { isStale: false, limitCents: 5000, percent: 24, resetsAt: SAMPLE_NOW + 11 * DAY, usedCents: 1200 },
  week: { isStale: false, percent: 61, resetsAt: SAMPLE_NOW + 3 * DAY },
}

const AGENT: AgentRow = {
  contextWindowSize: 1000000,
  cwd: `${HOME}/projects/app-fix-login`,
  description: 'Check the parser',
  effort: 'medium',
  label: 'Read files',
  model: 'claude-sonnet-5-5',
  name: 'Find callers',
  startTime: SAMPLE_NOW - 65000,
  status: 'running',
  tokenCount: 10000,
  type: 'Explore',
}

// `placeChips` gives `cwd` only in the place of `branch`, so the sample adds the chip of the same directory outside a
// repository. The rows take `cwd` from a folder location in the same way.
export const SAMPLE_BAND: readonly Chip[] = [
  ...sessionChips(SESSION, SAMPLE_NOW),
  ...placeChips(PLACE, HOME, false, SAMPLE_NOW),
  ...placeChips({ cwd: DIRECTORY, git: null, isMissing: false, link: null }, HOME, false, SAMPLE_NOW),
]

export const SAMPLE_USAGE: readonly Chip[] = usageChips(USAGE, SAMPLE_NOW)

export const SAMPLE_ROW: readonly Chip[] = [
  ...agentChips(AGENT, { branch: 'fix/login', isOnDefaultBranch: false, kind: 'branch', repo: 'app' }, SAMPLE_NOW),
  ...agentChips(AGENT, { kind: 'cwd', text: 'folder' }, SAMPLE_NOW).filter(chip => chip.name === 'cwd'),
]
