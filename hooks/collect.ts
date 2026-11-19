import type { EngineInterface } from 'claude-code'

import type { AgentPlace, GitFacts, PlaceFacts } from '../types/index.d.ts'
import { agentLevels } from './agent.ts'
import type { GitDirs } from './git.ts'
import {
  commonDirName, detectState, isDefaultBranch, isSubmoduleDir, parseCommonDir, parseDirs, parseGitFile, parseHead,
  parseRemote, parseRemoteHead, parseStash, parseStatus, parseSync, parseUnmerged, remoteNames, resolvePath,
  topLevelName,
} from './git.ts'
import { readPlace, writeAgents, writePlace } from './state.ts'

type Fresh = { cwd: string; remote: string | null }
type Request = { fresh: Fresh | null }
type Lane<T> = { isReading: boolean; pending: T | null }

const DIRS_ARGS = ['rev-parse', '--git-dir', '--git-common-dir']
// A row shows the repository and the branch alone, and one call gives both.
const LOCATION_ARGS = ['rev-parse', '--abbrev-ref', 'HEAD', '--git-common-dir']
const STASH_ARGS = ['rev-list', '--walk-reflogs', '--count', 'refs/stash']
// `all` lists each file of an untracked folder, so the count matches what an add would stage. Counting ahead and
// behind can be slow on a long divergence, and the sync call has a separate budget for it.
const STATUS_ARGS = ['status', '--porcelain=v2', '--branch', '--no-ahead-behind', '--untracked-files=all']
const SYNC_ARGS = ['rev-list', '--count', '--left-right', 'HEAD...@{u}']

// The index lock that a status takes to refresh the index would make the person's own git command fail meanwhile.
const NO_LOCKS = { GIT_OPTIONAL_LOCKS: '0' }

const placeLane: Lane<Request> = { isReading: false, pending: null }
const agentsLane: Lane<true> = { isReading: false, pending: null }

async function runGit(
  $: EngineInterface, cwd: string, timeoutMs: number, args: readonly string[],
): Promise<string | null> {
  try {
    const run = await $.process.run(['git', ...args], { cwd, env: NO_LOCKS, timeoutMs })

    return run.exitCode === 0 && !run.isStdoutTruncated ? run.stdout : null
  } catch {
    return null
  }
}

async function isThere($: EngineInterface, path: string): Promise<boolean> {
  return $.fs.exists(path).catch(() => false)
}

async function readText($: EngineInterface, path: string): Promise<string> {
  return $.fs.read(path).catch(() => '')
}

// A linked worktree and a submodule keep a `.git` file that names their git directory.
async function dirsAt($: EngineInterface, top: string, dotGit: string): Promise<GitDirs | null> {
  if (await isThere($, `${dotGit}/HEAD`)) {
    return { commonDir: dotGit, gitDir: dotGit }
  }
  const gitDir = parseGitFile(top, await readText($, dotGit))
  if (gitDir === null) {
    return null
  }
  return { commonDir: parseCommonDir(gitDir, await readText($, `${gitDir}/commondir`)), gitDir }
}

// Without git, or with git past its budget, the nearest `.git` above the directory still names the repository.
async function discoverDirs($: EngineInterface, dir: string): Promise<GitDirs | null> {
  const dotGit = resolvePath(dir, '.git')
  if (await isThere($, dotGit)) {
    return dirsAt($, dir, dotGit)
  }
  const parent = resolvePath(dir, '..')

  return parent === dir ? null : discoverDirs($, parent)
}

// A detached head has no symbolic ref, so a head that still resolves to a commit reads as `HEAD`.
async function refsBranch($: EngineInterface, cwd: string, timeoutMs: number): Promise<string | null> {
  const name = (await runGit($, cwd, timeoutMs, ['symbolic-ref', '--short', '-q', 'HEAD']))?.trim() ?? ''
  if (name !== '') {
    return name
  }
  return (await runGit($, cwd, timeoutMs, ['rev-parse', '--verify', '-q', 'HEAD'])) === null ? null : 'HEAD'
}

async function hasUnmergedIndex($: EngineInterface, cwd: string, timeoutMs: number): Promise<boolean> {
  const output = await runGit($, cwd, timeoutMs, ['ls-files', '--unmerged'])

  return output !== null && parseUnmerged(output)
}

async function remoteTrunk($: EngineInterface, commonDir: string, name: string): Promise<string | null> {
  return parseRemoteHead(await readText($, `${commonDir}/refs/remotes/${name}/HEAD`), name)
}

// `git pack-refs` leaves a remote's head as a loose file.
async function remoteTrunks($: EngineInterface, commonDir: string): Promise<string[]> {
  const names = remoteNames(await readText($, `${commonDir}/config`))
  const trunks = await Promise.all(names.map(name => remoteTrunk($, commonDir, name)))

  return trunks.filter(trunk => trunk !== null)
}

async function entryNames($: EngineInterface, dir: string): Promise<ReadonlySet<string>> {
  const entries = await $.fs.list(dir).catch(() => [])

  return new Set(entries.map(entry => entry.name))
}

// For a submodule `commonDirName` would answer `modules`.
async function localName(
  $: EngineInterface, cwd: string, timeoutMs: number, commonDir: string,
): Promise<string | null> {
  if (!isSubmoduleDir(commonDir)) {
    return commonDirName(commonDir)
  }
  const top = await runGit($, cwd, timeoutMs, ['rev-parse', '--show-toplevel'])

  return top === null ? null : topLevelName(cwd, top)
}

type Outputs = { stash: string | null; status: string | null; sync: string | null }

async function readGit(
  $: EngineInterface, cwd: string, timeoutMs: number, dirs: GitDirs, outputs: Outputs, remote: string | null,
): Promise<GitFacts> {
  const status = outputs.status === null ? null : parseStatus(outputs.status)
  const branch = status === null
    ? parseHead(await readText($, `${dirs.gitDir}/HEAD`)) ?? (await refsBranch($, cwd, timeoutMs))
    : status.branch
  const hasUnmerged = status === null ? await hasUnmergedIndex($, cwd, timeoutMs) : status.hasUnmerged
  const [trunks, markers] = await Promise.all([remoteTrunks($, dirs.commonDir), entryNames($, dirs.gitDir)])
  const linked = remote === null ? null : parseRemote(remote)
  const sync = outputs.sync === null ? null : parseSync(outputs.sync)

  return {
    ahead: sync?.ahead ?? 0,
    behind: sync?.behind ?? 0,
    branch,
    commonDir: dirs.commonDir,
    filesAdded: status?.added ?? 0,
    filesChanged: status?.changed ?? 0,
    filesRemoved: status?.removed ?? 0,
    isLinkedWorktree: dirs.gitDir !== dirs.commonDir,
    isOnDefaultBranch: branch !== null && isDefaultBranch(branch, trunks),
    repoName: linked?.name ?? await localName($, cwd, timeoutMs, dirs.commonDir),
    stash: outputs.stash === null ? 0 : parseStash(outputs.stash),
    state: detectState(hasUnmerged, markers),
    webUrl: linked?.webUrl ?? null,
  }
}

// Only the last read of the same directory knows what a removed one held. Its counts, its state and its link went
// with its files.
function keptIdentity(cwd: string, earlier: PlaceFacts | null): GitFacts | null {
  const known = earlier?.cwd === cwd ? earlier.git : null

  return known === null ? null : {
    ahead: 0,
    behind: 0,
    branch: known.branch,
    commonDir: null,
    filesAdded: 0,
    filesChanged: 0,
    filesRemoved: 0,
    isLinkedWorktree: false,
    isOnDefaultBranch: false,
    repoName: known.repoName,
    stash: 0,
    state: null,
    webUrl: null,
  }
}

export async function collectPlace(
  $: EngineInterface, cwd: string, timeoutMs: number, earlier: PlaceFacts | null, remote: string | null,
): Promise<PlaceFacts> {
  // A check that fails says nothing of the directory, so it reads as present.
  const isGone = await $.fs.exists(cwd).then(exists => !exists, () => false)
  if (isGone) {
    return { cwd, git: keptIdentity(cwd, earlier), isMissing: true, remote }
  }
  const [dirsOutput, sync, stash, status] = await Promise.all([
    runGit($, cwd, timeoutMs, DIRS_ARGS),
    runGit($, cwd, timeoutMs, SYNC_ARGS),
    runGit($, cwd, timeoutMs, STASH_ARGS),
    runGit($, cwd, timeoutMs, STATUS_ARGS),
  ])
  const dirs = (dirsOutput === null ? null : parseDirs(cwd, dirsOutput)) ?? await discoverDirs($, resolvePath(cwd, '.'))
  const git = dirs === null ? null : await readGit($, cwd, timeoutMs, dirs, { stash, status, sync }, remote)

  return { cwd, git, isMissing: false, remote }
}

export async function collectLocation($: EngineInterface, cwd: string, timeoutMs: number): Promise<AgentPlace | null> {
  const [branch = '', common = ''] = (await runGit($, cwd, timeoutMs, LOCATION_ARGS))?.split(/\r?\n/) ?? []
  if (branch === '' || common === '') {
    return null
  }
  const commonDir = resolvePath(cwd, common)
  const [trunks, repoName] = await Promise.all([remoteTrunks($, commonDir), localName($, cwd, timeoutMs, commonDir)])

  return repoName === null ? null : { branch, commonDir, isOnDefaultBranch: isDefaultBranch(branch, trunks), repoName }
}

// Reads of one kind run one at a time, so a git that hangs to the end of its budget never piles reads up behind it.
// A call during a read asks for one more, and `merge` folds its ask into the one that waits already.
async function oneAtATime<T>(
  lane: Lane<T>, request: T, merge: (waiting: T | null, request: T) => T, read: (request: T) => Promise<void>,
): Promise<void> {
  if (lane.isReading) {
    lane.pending = merge(lane.pending, request)
    return
  }
  lane.isReading = true
  let next: T | null = request
  while (next !== null) {
    await read(next).catch(() => undefined)
    next = lane.pending
    lane.pending = null
  }
  lane.isReading = false
}

async function readOnce($: EngineInterface, timeoutMs: number, fresh: Fresh | null): Promise<void> {
  const earlier = await readPlace($)
  const target = fresh ?? earlier
  if (target !== null) {
    await writePlace($, await collectPlace($, target.cwd, timeoutMs, earlier, target.remote))
  }
}

// A later trigger's directory replaces an earlier one's, and a trigger with none keeps it, so a change of directory
// is never lost to a tool call that follows it.
export async function refreshPlace(
  $: EngineInterface, timeoutMs: number, fresh: { cwd: string; remote: string | null } | null,
): Promise<void> {
  await oneAtATime(
    placeLane,
    { fresh },
    (waiting, request) => ({ fresh: request.fresh ?? waiting?.fresh ?? null }),
    request => readOnce($, timeoutMs, request.fresh),
  )
}

// An agent in the session's own directory shows no place, so that directory is not read. A directory that no listed
// agent uses leaves the state with this write.
async function readAgentPlaces($: EngineInterface, timeoutMs: number): Promise<void> {
  const agents = await $.agent.list()
  const sessionDir = (await readPlace($))?.cwd ?? null
  const dirs = new Set(
    agents.filter(agent => agent.kind === 'local_agent' && agent.cwd !== sessionDir).map(agent => agent.cwd),
  )
  const places = await Promise.all([...dirs].map(async dir => [dir, await collectLocation($, dir, timeoutMs)] as const))

  await writeAgents($, { levels: agentLevels(agents), places: Object.fromEntries(places) })
}

// A read lists the agents anew, so the asks that wait fold into one.
export async function refreshAgents($: EngineInterface, timeoutMs: number): Promise<void> {
  await oneAtATime(agentsLane, true, () => true, () => readAgentPlaces($, timeoutMs))
}
