import { expect, test } from 'claude-code/testing'

import {
  detectState, isDefaultBranch, isSubmoduleDir, parseCommonDir, parseGitFile, parseHead, parseRemote, parseStatus,
  parseSync, remoteNames, resolvePath,
} from './git.ts'

test('the status counts untracked, renamed and unmerged entries', () => {
  const output = '# branch.oid 2b6f0c1d8e9a7f3b4c5d6e7f8091a2b3c4d5e6f7\n' +
    '# branch.head feat/x\n' +
    '1 .M N... 100644 100644 100644 1111111 1111111 src/edited.ts\n' +
    '1 A. N... 000000 100644 100644 0000000 2222222 src/added.ts\n' +
    '1 D. N... 100644 000000 000000 3333333 0000000 src/deleted.ts\n' +
    '2 R. N... 100644 100644 100644 4444444 4444444 R100 src/new-name.ts\tsrc/old-name.ts\n' +
    'u UU N... 100644 100644 100644 100644 5555555 6666666 7777777 src/both.ts\n' +
    '? notes.txt\n'

  expect(parseStatus(output)).toEqual({ added: 2, branch: 'feat/x', changed: 3, hasUnmerged: true, removed: 1 })
})

test('a detached head reads HEAD', () => {
  expect(parseStatus('# branch.oid 2b6f0c1d8e9a7f3b4c5d6e7f8091a2b3c4d5e6f7\n# branch.head (detached)\n').branch)
    .toBe('HEAD')
  expect(parseStatus('# branch.oid (initial)\n# branch.head main\n').branch).toBe('main')
})

test('the sync numbers keep their sides', () => {
  expect(parseSync('1\t2\n')).toEqual({ ahead: 1, behind: 2 })
})

test('the default branch follows the remote\'s trunk', () => {
  expect(isDefaultBranch('trunk', ['trunk'])).toBe(true)
  expect(isDefaultBranch('main', ['trunk'])).toBe(false)
  expect(isDefaultBranch('release/1.0', ['release/1.0'])).toBe(true)
  expect(isDefaultBranch('1.0', ['release/1.0'])).toBe(false)
  expect(isDefaultBranch('main', [])).toBe(true)
  expect(isDefaultBranch('master', [])).toBe(true)
  expect(isDefaultBranch('trunk', [])).toBe(false)
})

test('an unmerged index is a conflict before a merge', () => {
  expect(detectState(true, new Set(['MERGE_HEAD']))).toBe('conflict')
  expect(detectState(false, new Set(['MERGE_HEAD']))).toBe('merge')
  expect(detectState(false, new Set(['rebase-merge']))).toBe('rebase')
  expect(detectState(false, new Set())).toBeNull()
})

test('a remote address gives a web address with no credential', () => {
  const app = { name: 'app', webUrl: 'https://github.com/acme/app' }

  expect(parseRemote('git@github.com:acme/app.git')).toEqual(app)
  expect(parseRemote('https://github.com/acme/app.git')).toEqual(app)
  expect(parseRemote('https://user:token@github.com/acme/app')).toEqual(app)
  expect(parseRemote('ssh://git@github.com:2222/acme/app.git')).toEqual(app)
  expect(parseRemote('/srv/git/app.git')).toBeNull()
  expect(parseRemote('file://server/share/app.git')).toBeNull()
  expect(parseRemote('a@b@github.com:acme/app')).toBeNull()
  expect(parseRemote('hg::https://user:tok@example.org/team/app')).toBeNull()
})

test('a remote\'s name of the config never leaves the git directory', () => {
  // The config doubles each backslash of a name, so the third remote is named `..\..\x`.
  const config = '[remote "origin"]\n\turl = git@github.com:acme/app.git\n' +
    '[remote "../../x"]\n\turl = /srv/x\n' +
    '[remote "..\\\\..\\\\x"]\n\turl = /srv/x\n'

  expect(remoteNames(config)).toEqual(['origin'])
})

test('the head file names a branch, a detached head or nothing', () => {
  expect(parseHead('ref: refs/heads/feat/x\n')).toBe('feat/x')
  expect(parseHead('ref: refs/heads/.invalid\n')).toBeNull()
  expect(parseHead('2b6f0c1d8e9a7f3b4c5d6e7f8091a2b3c4d5e6f7\n')).toBe('HEAD')
  expect(parseHead('garbage\n')).toBeNull()
})

test('a submodule\'s git directory is told from a repository\'s', () => {
  expect(isSubmoduleDir('/w/super/.git/modules/lib')).toBe(true)
  expect(isSubmoduleDir('/w/modules/.git')).toBe(false)
  expect(isSubmoduleDir('/w/super/.git/worktrees/wt/modules/lib')).toBe(true)
  expect(isSubmoduleDir('/w/worktrees/modules/.git')).toBe(false)
})

test('a Windows path keeps its drive', () => {
  // From a subdirectory git prints the git directory whole and the common directory relative to it.
  expect(resolvePath('C:\\w\\app\\src', 'C:/w/app/.git')).toBe('C:/w/app/.git')
  expect(resolvePath('C:\\w\\app\\src', '../.git')).toBe('C:/w/app/.git')
})

test('a .git file leads to its own git directory and the shared one', () => {
  expect(parseGitFile('/w/super/lib', 'gitdir: ../.git/modules/lib\n')).toBe('/w/super/.git/modules/lib')
  expect(parseCommonDir('/w/app/.git/worktrees/wt', '../..\n')).toBe('/w/app/.git')
})
