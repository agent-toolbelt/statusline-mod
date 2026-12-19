import type { EngineInterface } from 'claude-code'

import type { AgentPlace, GitFacts, KeptPlace, Layout, PlaceFacts, RemoteLink } from '../types/index.d.ts'
import { agentLevels } from './agent.ts'
import type { GitDirs } from './git.ts'
import {
  commonDirName, detectState, isDefaultBranch, isSubmoduleDir, parseCommit, parseCommonDir, parseDirs, parseGitFile,
  parseHead, parseNumstat, parseRemoteHead, parseStash, parseStatus, parseSubfolder, parseSync, parseUnmerged,
  remoteNames, resolvePath, topLevelName,
} from './git.ts'
import { isShownOnBand } from './layout.ts'
import { readLayout, readPlace, writeAgents, writePlace } from './state.ts'

type Fresh = { cwd: string; link: RemoteLink | null }
type Request = { fresh: Fresh | null; isTrigger: boolean }
type Lane<T> = { isReading: boolean; pending: T | null }

// `diff.relative` would leave out each changed line outside the session's directory. A git that does not know the
// setting ignores it under `-c`, where a git that lacks the option `--no-relative` would refuse the call.
// `diff.autoRefreshIndex` would take the index lock to refresh the entry of a file whose stat changed and whose
// content did not, a refresh that `GIT_OPTIONAL_LOCKS` does not stop. Without `--`, an entry named `HEAD` in the
// session's directory makes `HEAD` ambiguous and git refuses the call.
const DIFF_ARGS = ['-c', 'diff.relative=false', '-c', 'diff.autoRefreshIndex=false', 'diff', '--numstat', 'HEAD', '--']
const DIRS_ARGS = ['rev-parse', '--git-dir', '--git-common-dir', '--show-prefix']
// A row shows the repository and the branch alone, and one call gives both.
const LOCATION_ARGS = ['rev-parse', '--abbrev-ref', 'HEAD', '--git-common-dir']
// `log.showSignature` would put the lines of a signature check in front of the hash, and `i18n.logOutputEncoding` at
// UTF-16 would write the hash and the time in a form that `parseCommit` does not read.
const LOG_ARGS = ['log', '-1', '--no-show-signature', '--encoding=UTF-8', '--abbrev=7', '--format=%h%n%ct']
const STASH_ARGS = ['rev-list', '--walk-reflogs', '--count', 'refs/stash']
// `all` lists each file of an untracked folder, so the count matches what an add would stage. Counting ahead and
// behind can be slow on a long divergence, and the sync call has a separate budget for it.
const STATUS_ARGS = ['status', '--porcelain=v2', '--branch', '--no-ahead-behind', '--untracked-files=all']
const SYNC_ARGS = ['rev-list', '--count', '--left-right', 'HEAD...@{u}']

// The index lock that a status takes to refresh the index would make the person's own git command fail meanwhile.
const NO_LOCKS = { GIT_OPTIONAL_LOCKS: '0' }

// The lane holds the reads to one under way and one that waits, so a burst of file tools would run `git status` back
// to back.
const TRIGGER_FLOOR_MS = 2000

const placeLane: Lane<Request> = { isReading: false, pending: null }
const agentsLane: Lane<true> = { isReading: false, pending: null }

let lastTriggerStart: number | null = null
let orderedAt: number | null = null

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

type Outputs = {
  diff: string | null
  dirs: string | null
  log: string | null
  stash: string | null
  status: string | null
  sync: string | null
}

async function readGit(
  $: EngineInterface, cwd: string, timeoutMs: number, dirs: GitDirs, outputs: Outputs, link: RemoteLink | null,
): Promise<GitFacts> {
  const status = outputs.status === null ? null : parseStatus(outputs.status)
  const branch = status === null
    ? parseHead(await readText($, `${dirs.gitDir}/HEAD`)) ?? (await refsBranch($, cwd, timeoutMs))
    : status.branch
  const hasUnmerged = status === null ? await hasUnmergedIndex($, cwd, timeoutMs) : status.hasUnmerged
  const [trunks, markers] = await Promise.all([remoteTrunks($, dirs.commonDir), entryNames($, dirs.gitDir)])
  const sync = outputs.sync === null ? null : parseSync(outputs.sync)
  const lines = outputs.diff === null ? null : parseNumstat(outputs.diff)

  return {
    ahead: sync?.ahead ?? 0,
    behind: sync?.behind ?? 0,
    branch,
    commit: outputs.log === null ? null : parseCommit(outputs.log),
    commonDir: dirs.commonDir,
    filesAdded: status?.added ?? 0,
    filesChanged: status?.changed ?? 0,
    filesRemoved: status?.removed ?? 0,
    isLinkedWorktree: dirs.gitDir !== dirs.commonDir,
    isOnDefaultBranch: branch !== null && isDefaultBranch(branch, trunks),
    linesAdded: lines?.added ?? 0,
    linesRemoved: lines?.removed ?? 0,
    repoName: link?.name ?? await localName($, cwd, timeoutMs, dirs.commonDir),
    stash: outputs.stash === null ? 0 : parseStash(outputs.stash),
    state: detectState(hasUnmerged, markers),
    subfolder: outputs.dirs === null ? null : parseSubfolder(outputs.dirs),
    webUrl: link?.webUrl ?? null,
  }
}

// Git can no longer read a removed directory, so its branch and repository name come from the last read of the same
// directory, which can itself be one that found it gone.
function keptPlace(cwd: string, earlier: PlaceFacts | null): KeptPlace | null {
  if (earlier === null || earlier.cwd !== cwd) {
    return null
  }
  if (earlier.isMissing) {
    return earlier.kept
  }
  const { git } = earlier

  return git === null || git.branch === null ? null : { branch: git.branch, repoName: git.repoName }
}

// The default layout hides `git_commit` and `git_lines`, and no line draws the answer of a hidden chip's call, so a
// read starts the call of each of the two chips only while the layout shows the chip.
async function collectPlace(
  $: EngineInterface, cwd: string, timeoutMs: number, earlier: PlaceFacts | null, link: RemoteLink | null,
  layout: Layout,
): Promise<PlaceFacts> {
  // A check that fails says nothing of the directory, so it reads as present.
  const isGone = await $.fs.exists(cwd).then(exists => !exists, () => false)
  if (isGone) {
    return { cwd, isMissing: true, kept: keptPlace(cwd, earlier), link }
  }
  const [dirsOutput, sync, stash, status, log, diff] = await Promise.all([
    runGit($, cwd, timeoutMs, DIRS_ARGS),
    runGit($, cwd, timeoutMs, SYNC_ARGS),
    runGit($, cwd, timeoutMs, STASH_ARGS),
    runGit($, cwd, timeoutMs, STATUS_ARGS),
    isShownOnBand(layout, 'git_commit') ? runGit($, cwd, timeoutMs, LOG_ARGS) : null,
    isShownOnBand(layout, 'git_lines') ? runGit($, cwd, timeoutMs, DIFF_ARGS) : null,
  ])
  const dirs = (dirsOutput === null ? null : parseDirs(cwd, dirsOutput)) ?? await discoverDirs($, resolvePath(cwd, '.'))
  const outputs = { diff, dirs: dirsOutput, log, stash, status, sync }
  const git = dirs === null ? null : await readGit($, cwd, timeoutMs, dirs, outputs, link)

  return { cwd, git, isMissing: false, link }
}

async function collectLocation($: EngineInterface, cwd: string, timeoutMs: number): Promise<AgentPlace | null> {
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

// A trigger's read that waited behind one under way starts after its trigger, and the floor counts from the read.
async function markTriggerStart($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  if (lastTriggerStart === null || now > lastTriggerStart) {
    lastTriggerStart = now
  }
}

async function readOnce($: EngineInterface, timeoutMs: number, request: Request): Promise<void> {
  if (request.isTrigger) {
    await markTriggerStart($).catch(() => undefined)
  }
  const [earlier, layout] = await Promise.all([readPlace($), readLayout($)])
  const target = request.fresh ?? earlier
  if (target !== null) {
    await writePlace($, await collectPlace($, target.cwd, timeoutMs, earlier, target.link, layout))
  }
}

// A later trigger's directory replaces an earlier one's, and a trigger with none keeps it, so a change of directory
// is never lost to a tool call that follows it. A fold that holds a trigger's ask stays a trigger's read, so its start
// counts for the floor.
async function requestPlaceRead($: EngineInterface, timeoutMs: number, request: Request): Promise<void> {
  await oneAtATime(
    placeLane,
    request,
    (waiting, later) => ({
      fresh: later.fresh ?? waiting?.fresh ?? null,
      isTrigger: later.isTrigger || waiting?.isTrigger === true,
    }),
    next => readOnce($, timeoutMs, next),
  )
}

export async function refreshPlace($: EngineInterface, timeoutMs: number, fresh: Fresh): Promise<void> {
  await requestPlaceRead($, timeoutMs, { fresh, isTrigger: false })
}

// A time more than the floor before `until` comes from a clock that moved back, and counts as past it.
function isHeldUntil(now: number, until: number | null): boolean {
  return until !== null && now < until && until - now <= TRIGGER_FLOOR_MS
}

// No wait lies between the caller's clock read and the marks, so of two triggers that arrive together one alone starts
// a read.
async function triggerAt($: EngineInterface, timeoutMs: number, now: number): Promise<void> {
  if (isHeldUntil(now, orderedAt)) {
    return
  }
  const earliest = lastTriggerStart === null ? now : lastTriggerStart + TRIGGER_FLOOR_MS
  if (isHeldUntil(now, earliest)) {
    orderedAt = earliest
    $.clock.after(earliest - now, () => {
      void fireOrder($, timeoutMs, earliest).catch(() => undefined)
    })
    return
  }
  lastTriggerStart = now
  orderedAt = null
  await requestPlaceRead($, timeoutMs, { fresh: null, isTrigger: true })
}

// The timer of an order that a read cleared, or that a later order replaced, finds a different order and leaves. A
// read that started since the order holds the next one once more.
async function fireOrder($: EngineInterface, timeoutMs: number, at: number): Promise<void> {
  const now = await $.clock.now()
  if (orderedAt === at) {
    orderedAt = null
    await triggerAt($, timeoutMs, now)
  }
}

// An agent in a different directory works most often in a worktree of its own, whose files the band does not show.
// The check compares the two directories, so a change that such an agent makes in the session's repository shows
// with the tick's read, which starts within 10 seconds.
async function isInSessionPlace($: EngineInterface): Promise<boolean> {
  const [cwd, place] = await Promise.all([$.session.cwd().catch(() => null), readPlace($).catch(() => null)])

  return place !== null && cwd === place.cwd
}

export async function refreshOnTrigger($: EngineInterface, timeoutMs: number, isAgentEvent: boolean): Promise<void> {
  if (isAgentEvent && !(await isInSessionPlace($))) {
    return
  }
  await triggerAt($, timeoutMs, await $.clock.now())
}

// An agent in the session's own directory shows no place, so that directory is not read. A directory that no listed
// agent uses leaves the state with this write.
async function readAgentPlaces($: EngineInterface, timeoutMs: number): Promise<void> {
  const [agents, session] = await Promise.all([$.agent.list(), readPlace($)])
  const sessionDir = session?.cwd ?? null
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
