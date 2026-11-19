import type { GitState } from '../types/index.d.ts'

export type Status = { added: number; branch: string | null; changed: number; hasUnmerged: boolean; removed: number }

const HEAD_LINE = '# branch.head '
const REMOTES = 'refs/remotes/'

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

// The scp form `[user@]host:path`. A single letter before the colon is a drive of a Windows path.
const SCP = /^(?:[^@/]+@)?([^/:]+):(.*)$/

function hostAndPath(address: string): { host: string; path: string } | null {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(address)) {
    try {
      const url = new URL(address)

      return { host: url.hostname.toLowerCase(), path: url.pathname }
    } catch {
      return null
    }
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
export function parseRemote(remote: string): { name: string; webUrl: string } | null {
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

// A remote's name and a branch's name can each hold a slash, so a target names the branch when it ends in it after a
// remote's name of at least one character. A fork has two trunks, its own and its upstream's, and both read as default.
export function isDefaultBranch(branch: string, remoteHeads: readonly string[]): boolean {
  if (remoteHeads.length === 0) {
    return USUAL_TRUNKS.has(branch)
  }
  return remoteHeads.some(head =>
    head.startsWith(REMOTES) && head.endsWith(`/${branch}`) && head.length > REMOTES.length + branch.length + 1)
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
