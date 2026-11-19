import { expect, test } from 'claude-code/testing'

import { detectState, isDefaultBranch, parseRemote, parseStatus, parseSync } from './git.ts'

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
  expect(isDefaultBranch('trunk', ['refs/remotes/origin/trunk'])).toBe(true)
  expect(isDefaultBranch('main', ['refs/remotes/origin/trunk'])).toBe(false)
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
})
