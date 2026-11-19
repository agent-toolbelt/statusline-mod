import type { EngineInterface } from 'claude-code'

import type { GitFacts, PlaceFacts } from '../types/index.d.ts'
import { detectState, isDefaultBranch, parseRemote, parseStatus, parseSync } from './git.ts'
import { readPlace, writePlace } from './state.ts'

type Dirs = { commonDir: string; gitDir: string }
type Fresh = { cwd: string; remote: string | null }
type Request = { fresh: Fresh | null }

const DIRS_ARGS = ['rev-parse', '--git-dir', '--git-common-dir']
const STASH_ARGS = ['rev-list', '--walk-reflogs', '--count', 'refs/stash']
// `all` lists each file of an untracked folder, so the count matches what an add would stage. The sync call already
// counts ahead and behind, and on a long divergence that count alone can use up the status's budget.
const STATUS_ARGS = ['status', '--porcelain=v2', '--branch', '--no-ahead-behind', '--untracked-files=all']
const SYNC_ARGS = ['rev-list', '--count', '--left-right', 'HEAD...@{u}']

// The index lock that a status takes to refresh the index would make the person's own git command fail meanwhile.
const NO_LOCKS = { GIT_OPTIONAL_LOCKS: '0' }

const HEADS_PREFIX = 'ref: refs/heads/'

let isReading = false
// A trigger during a read asks for one more. A later trigger's directory replaces an earlier one's, and a trigger
// with none keeps it, so a change of directory is never lost to a tool call that follows it.
let pending: Request | null = null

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

function isAbsolute(path: string): boolean {
  return /^([A-Za-z]:)?[\\/]/.test(path)
}

// Git prints a directory relative to the one it ran in, so each path is made whole with `.` and `..` folded.
function resolvePath(base: string, path: string): string {
  const [head = '', ...parts] = (isAbsolute(path) ? path : `${base}/${path}`).split(/[\\/]/)
  const kept: string[] = []
  for (const part of parts) {
    if (part === '..') {
      kept.pop()
    } else if (part !== '' && part !== '.') {
      kept.push(part)
    }
  }
  return `${head}/${kept.join('/')}`
}

function lastName(path: string): string | null {
  return path.split('/').filter(part => part !== '').at(-1) ?? null
}

function parseDirs(cwd: string, output: string): Dirs | null {
  const [gitDir = '', commonDir = ''] = output.split(/\r?\n/)
  if (gitDir === '' || commonDir === '') {
    return null
  }
  return { commonDir: resolvePath(cwd, commonDir), gitDir: resolvePath(cwd, gitDir) }
}

async function isThere($: EngineInterface, path: string): Promise<boolean> {
  return $.fs.exists(path).catch(() => false)
}

async function readText($: EngineInterface, path: string): Promise<string> {
  return $.fs.read(path).catch(() => '')
}

// A linked worktree and a submodule keep a `.git` file that names their git directory.
async function dirsAt($: EngineInterface, top: string, dotGit: string): Promise<Dirs | null> {
  if (await isThere($, `${dotGit}/HEAD`)) {
    return { commonDir: dotGit, gitDir: dotGit }
  }
  const named = /^gitdir: (.+)$/m.exec(await readText($, dotGit))?.[1]?.trim()
  if (named === undefined) {
    return null
  }
  const gitDir = resolvePath(top, named)
  const common = (await readText($, `${gitDir}/commondir`)).trim()

  return { commonDir: common === '' ? gitDir : resolvePath(gitDir, common), gitDir }
}

// Without git, or with git past its budget, the nearest `.git` above the directory still names the repository.
async function discoverDirs($: EngineInterface, dir: string): Promise<Dirs | null> {
  const dotGit = resolvePath(dir, '.git')
  if (await isThere($, dotGit)) {
    return dirsAt($, dir, dotGit)
  }
  const parent = resolvePath(dir, '..')

  return parent === dir ? null : discoverDirs($, parent)
}

async function headBranch($: EngineInterface, gitDir: string): Promise<string | null> {
  const head = (await readText($, `${gitDir}/HEAD`)).trim()
  if (head.startsWith(HEADS_PREFIX)) {
    const name = head.slice(HEADS_PREFIX.length)
    // A reftable repository keeps this placeholder in the file.
    return name === '' || name === '.invalid' ? null : name
  }
  return /^[0-9a-f]{40,}$/i.test(head) ? 'HEAD' : null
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
  return ((await runGit($, cwd, timeoutMs, ['ls-files', '--unmerged']))?.trim() ?? '') !== ''
}

// Git writes `[remote "a\"b"]` for a remote named `a"b`.
function unquote(raw: string): string | null {
  if (raw.length < 2 || !raw.startsWith('"') || !raw.endsWith('"')) {
    return null
  }
  let name = ''
  let isEscaped = false
  for (const char of raw.slice(1, -1)) {
    if (!isEscaped && char === '\\') {
      isEscaped = true
    } else {
      name += char
      isEscaped = false
    }
  }
  return isEscaped ? null : name
}

// A folder path under `refs/remotes` reads two ways once a remote's name holds a slash, so the config lists the names.
function remoteNames(config: string): string[] {
  const names: string[] = []
  for (const line of config.split(/\r?\n/)) {
    const quoted = /^\s*\[\s*remote\s+(".*")\s*\]\s*$/.exec(line)?.[1]
    const name = quoted === undefined ? null : unquote(quoted)
    // A `..` part would take the read of the head file out of `refs/remotes`.
    if (name !== null && name !== '' && !name.split('/').includes('..') && !names.includes(name)) {
      names.push(name)
    }
  }
  return names
}

async function remoteHead($: EngineInterface, commonDir: string, name: string): Promise<string | null> {
  const head = (await readText($, `${commonDir}/refs/remotes/${name}/HEAD`)).trim()
  const target = head.startsWith('ref: ') ? head.slice('ref: '.length) : ''

  return target.startsWith(`refs/remotes/${name}/`) ? target : null
}

// Packing the refs leaves symbolic refs as loose files, so the remote heads read with no git call.
async function remoteHeads($: EngineInterface, commonDir: string): Promise<string[]> {
  const names = remoteNames(await readText($, `${commonDir}/config`))
  const heads = await Promise.all(names.map(name => remoteHead($, commonDir, name)))

  return heads.filter(head => head !== null)
}

async function entryNames($: EngineInterface, dir: string): Promise<ReadonlySet<string>> {
  const entries = await $.fs.list(dir).catch(() => [])

  return new Set(entries.map(entry => entry.name))
}

// Git keeps a submodule's repository in `.git/modules`, or in `worktrees/<name>/modules` for a superproject's linked
// worktree.
function isSubmoduleDir(commonDir: string): boolean {
  const parts = commonDir.split('/')

  return parts.some((part, at) => part === 'modules' && (parts[at - 1] === '.git' || parts[at - 2] === 'worktrees'))
}

// A linked worktree's folder can have any name, so the folder that holds the shared git directory names the
// repository. For a submodule that folder is `modules`, and the checkout's own folder names it.
async function localName(
  $: EngineInterface, cwd: string, timeoutMs: number, commonDir: string,
): Promise<string | null> {
  if (!isSubmoduleDir(commonDir)) {
    const parts = commonDir.split('/')

    return parts.length < 3 ? null : parts.at(-2) ?? null
  }
  const top = await runGit($, cwd, timeoutMs, ['rev-parse', '--show-toplevel'])

  return top === null ? null : lastName(resolvePath(cwd, top.trim()))
}

function stashCount(output: string | null): number {
  const text = output?.trim() ?? ''

  return /^\d+$/.test(text) ? Number(text) : 0
}

type Outputs = { stash: string | null; status: string | null; sync: string | null }

async function readGit(
  $: EngineInterface, cwd: string, timeoutMs: number, dirs: Dirs, outputs: Outputs, remote: string | null,
): Promise<GitFacts> {
  const status = outputs.status === null ? null : parseStatus(outputs.status)
  // A status that failed leaves the branch to the HEAD file, and to the ref store where a reftable repository keeps
  // only a placeholder in that file.
  const branch = status === null
    ? (await headBranch($, dirs.gitDir)) ?? (await refsBranch($, cwd, timeoutMs))
    : status.branch
  // With no status a conflict would read as a plain merge, so the index is asked for its unmerged paths.
  const hasUnmerged = status === null ? await hasUnmergedIndex($, cwd, timeoutMs) : status.hasUnmerged
  const [heads, markers] = await Promise.all([remoteHeads($, dirs.commonDir), entryNames($, dirs.gitDir)])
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
    isOnDefaultBranch: branch !== null && isDefaultBranch(branch, heads),
    repoName: linked?.name ?? await localName($, cwd, timeoutMs, dirs.commonDir),
    stash: stashCount(outputs.stash),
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

function takePending(): Request | null {
  const next = pending
  pending = null

  return next
}

async function readOnce($: EngineInterface, timeoutMs: number, fresh: Fresh | null): Promise<void> {
  const earlier = await readPlace($)
  const target = fresh ?? earlier
  if (target !== null) {
    await writePlace($, await collectPlace($, target.cwd, timeoutMs, earlier, target.remote))
  }
}

// Reads run one at a time, so a git that hangs to the end of its budget never piles reads up behind it.
export async function refreshPlace(
  $: EngineInterface, timeoutMs: number, fresh: { cwd: string; remote: string | null } | null,
): Promise<void> {
  if (isReading) {
    pending = { fresh: fresh ?? pending?.fresh ?? null }
    return
  }
  isReading = true
  let request: Request | null = { fresh }
  while (request !== null) {
    await readOnce($, timeoutMs, request.fresh).catch(() => undefined)
    request = takePending()
  }
  isReading = false
}
