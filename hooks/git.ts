import type { GitCommit, GitState, RemoteLink } from '../types/index.d.ts'

type Status = { added: number; branch: string | null; changed: number; hasUnmerged: boolean; removed: number }

const HEAD_LINE = '# branch.head '

// With no remote head to go by, the two common trunk names stand in.
const USUAL_TRUNKS: ReadonlySet<string> = new Set(['main', 'master'])

export function parseStatus(output: string): Status {
  const status: Status = { added: 0, branch: null, changed: 0, hasUnmerged: false, removed: 0 }
  for (const line of output.split(/\r?\n/)) {
    if (line.startsWith(HEAD_LINE)) {
      const head = line.slice(HEAD_LINE.length)
      // `HEAD` is what git's own commands print for a detached head.
      status.branch = head === '(detached)' ? 'HEAD' : head
      continue
    }
    const [kind, code] = line.split(' ')
    if (kind === '?') {
      status.added += 1
    } else if (kind === 'u') {
      status.hasUnmerged = true
      status.changed += 1
    } else if ((kind === '1' || kind === '2') && code !== undefined) {
      if (code.includes('A')) {
        status.added += 1
      } else if (code.includes('D')) {
        status.removed += 1
      } else {
        status.changed += 1
      }
    }
  }
  return status
}

function count(text: string): number {
  return /^\d+$/.test(text) ? Number(text) : 0
}

export function parseSync(output: string): { ahead: number; behind: number } | null {
  const [ahead, behind] = output.trim().split(/\s+/)

  return ahead === undefined || behind === undefined ? null : { ahead: count(ahead), behind: count(behind) }
}

// The scp form `[user@]host:path`. A single letter before the colon is a drive of a Windows path. A host holds no
// `@`, so an address with a second one gives no link, and no part of its user reaches the band.
const SCP = /^(?:[^@/]+@)?([^/:@]+):(.*)$/

// A `file://` address can name a server too, and a file share has no web page.
const WEB_SCHEMES: ReadonlySet<string> = new Set(['git:', 'http:', 'https:', 'ssh:'])

// Git reads `transport::address` as a call of a remote helper. The scp form would take the transport for a host and
// the nested address, its user and token included, for a path. Git allows letters and digits in a transport's name,
// and `+`, `-` and `.` after the first character.
const HELPER = /^[a-z0-9][a-z0-9+.-]*::/i

function hostAndPath(address: string): { host: string; path: string } | null {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(address)) {
    try {
      const url = new URL(address)

      return WEB_SCHEMES.has(url.protocol) ? { host: url.hostname.toLowerCase(), path: url.pathname } : null
    } catch {
      return null
    }
  }
  if (HELPER.test(address)) {
    return null
  }
  const scp = SCP.exec(address)
  const host = scp?.[1]
  if (scp === null || host === undefined || /^[a-z]$/i.test(host)) {
    return null
  }
  return { host: host.toLowerCase(), path: scp[2] ?? '' }
}

// The web address takes the host and the path alone, so a user, a token or a port of the remote never reaches a
// span or a link.
export function parseRemote(remote: string): RemoteLink | null {
  const parts = hostAndPath(remote.trim())
  if (parts === null || parts.host === '') {
    return null
  }
  const segments = parts.path.replace(/\/+$/, '').replace(/\.git$/, '').split('/').filter(segment => segment !== '')
  const name = segments.at(-1)
  if (segments.length < 2 || name === undefined) {
    return null
  }
  return { name, webUrl: `https://${parts.host}/${segments.join('/')}` }
}

// A fork has two trunks, its own and its upstream's, and both read as default.
export function isDefaultBranch(branch: string, trunks: readonly string[]): boolean {
  return trunks.length === 0 ? USUAL_TRUNKS.has(branch) : trunks.includes(branch)
}

// A stash pop that stops on a conflict writes no marker, so the unmerged paths decide first.
export function detectState(hasUnmerged: boolean, files: ReadonlySet<string>): GitState | null {
  if (hasUnmerged) {
    return 'conflict'
  }
  if (files.has('MERGE_HEAD')) {
    return 'merge'
  }
  if (files.has('rebase-merge') || files.has('rebase-apply')) {
    return 'rebase'
  }
  if (files.has('CHERRY_PICK_HEAD')) {
    return 'cherry-pick'
  }
  if (files.has('REVERT_HEAD')) {
    return 'revert'
  }
  return null
}

export type GitDirs = { commonDir: string; gitDir: string }

const HEADS_PREFIX = 'ref: refs/heads/'

function isAbsolute(path: string): boolean {
  return /^([A-Za-z]:)?[\\/]/.test(path)
}

// Git prints a directory relative to the one it ran in, so each path is made whole with `.` and `..` folded.
export function resolvePath(base: string, path: string): string {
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

export function parseDirs(cwd: string, output: string): GitDirs | null {
  const [gitDir = '', commonDir = ''] = output.split(/\r?\n/)
  if (gitDir === '' || commonDir === '') {
    return null
  }
  return { commonDir: resolvePath(cwd, commonDir), gitDir: resolvePath(cwd, gitDir) }
}

// `--show-prefix` prints the path as the third line of the call for the git directories, empty at the top of the
// working tree.
export function parseSubfolder(output: string): string | null {
  const [, , prefix = ''] = output.split(/\r?\n/)

  return prefix === '' ? null : prefix
}

export function parseGitFile(top: string, text: string): string | null {
  const named = /^gitdir: (.+)$/m.exec(text)?.[1]?.trim()

  return named === undefined ? null : resolvePath(top, named)
}

export function parseCommonDir(gitDir: string, text: string): string {
  const common = text.trim()

  return common === '' ? gitDir : resolvePath(gitDir, common)
}

export function parseHead(text: string): string | null {
  const head = text.trim()
  if (head.startsWith(HEADS_PREFIX)) {
    const name = head.slice(HEADS_PREFIX.length)
    // `.invalid` is what a reftable repository writes here, because its refs live in tables.
    return name === '' || name === '.invalid' ? null : name
  }
  return /^[0-9a-f]{40,}$/i.test(head) ? 'HEAD' : null
}

export function parseUnmerged(output: string): boolean {
  return output.trim() !== ''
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
export function remoteNames(config: string): string[] {
  const names: string[] = []
  for (const line of config.split(/\r?\n/)) {
    const quoted = /^\s*\[\s*remote\s+(".*")\s*\]\s*$/.exec(line)?.[1]
    const name = quoted === undefined ? null : unquote(quoted)
    // A `..` part would take the read of the head file out of `refs/remotes`, and Windows splits a path at `\` too.
    if (name !== null && name !== '' && !name.split(/[\\/]/).includes('..') && !names.includes(name)) {
      names.push(name)
    }
  }
  return names
}

export function parseRemoteHead(text: string, remote: string): string | null {
  const head = text.trim()
  const target = head.startsWith('ref: ') ? head.slice('ref: '.length) : ''
  const prefix = `refs/remotes/${remote}/`

  return target.startsWith(prefix) ? target.slice(prefix.length) : null
}

export function isSubmoduleDir(commonDir: string): boolean {
  const parts = commonDir.split('/')

  return parts.some((part, at) => {
    const isInGitDir = parts[at - 1] === '.git'
    const isInLinkedWorktree = parts[at - 2] === 'worktrees'

    return part === 'modules' && (isInGitDir || isInLinkedWorktree)
  })
}

// A linked worktree's folder can have any name, so the folder that holds the shared git directory names the
// repository.
export function commonDirName(commonDir: string): string | null {
  const parts = commonDir.split('/')

  return parts.length < 3 ? null : parts.at(-2) ?? null
}

export function topLevelName(cwd: string, output: string): string | null {
  return lastName(resolvePath(cwd, output.trim()))
}

export function parseStash(output: string): number {
  return count(output.trim())
}

// Git prints the committer's time in seconds.
export function parseCommit(output: string): GitCommit {
  const [hash = '', time = ''] = output.split(/\r?\n/)

  return { hash, time: count(time) * 1000 }
}

// A binary file has `-` in place of both counts and adds none.
export function parseNumstat(output: string): { added: number; removed: number } {
  const sums = { added: 0, removed: 0 }
  for (const line of output.split(/\r?\n/)) {
    const [added = '', removed = ''] = line.split('\t')
    sums.added += count(added)
    sums.removed += count(removed)
  }
  return sums
}
