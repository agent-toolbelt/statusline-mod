import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { PlaceFacts } from '../types/index.d.ts'
import type { GitAnswers } from './testing.ts'
import { bandRows, fakeHost, gitReads, spanColor, startSession } from './testing.ts'

const HEAD_FILE = { '/w/app/.git/HEAD': 'ref: refs/heads/feat/x\n' }
const STATUS = '# branch.oid 2b6f0c1d8e9a7f3b4c5d6e7f8091a2b3c4d5e6f7\n# branch.head feat/x\n'

// A clean checkout of `feat/x` at its top directory, in step with its upstream and with no stash.
const CLEAN: GitAnswers = { dirs: '.git\n.git\n', stash: '0\n', status: STATUS, sync: '0\t0\n' }

const TURN = { answer: '', durationMs: 0, isAborted: false, reason: 'answer', turnId: 'turn-1' } as const

async function placeLine($: Engine): Promise<string[] | undefined> {
  return (await bandRows($))[1]
}

test('a call that runs out of time costs its own chips', async ($, on) => {
  const host = fakeHost(on, {
    cwd: '/w/app',
    files: HEAD_FILE,
    git: { dirs: '.git\n.git\n', stash: '1\n', sync: '0\t0\n' },
  })
  await startSession($, host)

  expect(await placeLine($)).toEqual(['⎇ app/feat/x', 'stash:1'])
})

test('git is not installed', async ($, on) => {
  const host = fakeHost(on, { cwd: '/w/app', files: HEAD_FILE })
  await startSession($, host)
  expect(await placeLine($)).toEqual(['⎇ app/feat/x'])

  const first = host.runs.length
  await host.clock.advance(10000)
  expect(host.runs.slice(first)).toEqual(host.runs.slice(0, first))
})

test('a status that the engine cut counts as no status', async ($, on) => {
  const status = {
    exitCode: 0,
    isStderrTruncated: false,
    isStdoutTruncated: true,
    stderr: '',
    stdout: `${STATUS}1 .M N... 100644 100644 100644 1111111 1111111 src/edited.ts\n`,
  }
  const host = fakeHost(on, { cwd: '/w/app', files: HEAD_FILE, git: { ...CLEAN, status } })
  await startSession($, host)

  expect(await placeLine($)).toEqual(['⎇ app/feat/x'])
})

test('the state holds the origin\'s link and no part of its address', async ($, on) => {
  const host = fakeHost(on, {
    cwd: '/w/app',
    dirs: ['/w/app'],
    git: CLEAN,
    remote: 'https://user:tok@github.com/acme/app.git',
  })
  // Each place that the mod writes to the state, oldest first.
  const places: (PlaceFacts | null)[] = []
  on('state.set', (_, e, next) => {
    if (e.key === 'place') {
      places.push(e.value)
    }
    return next(e)
  })
  await startSession($, host)
  const place = places.at(-1)

  expect(JSON.stringify(place)).not.toContain('user')
  expect(JSON.stringify(place)).not.toContain('tok')
  expect(place?.link).toEqual({ name: 'app', webUrl: 'https://github.com/acme/app' })
})

test('a read that finds the same place writes no place', async ($, on) => {
  const host = fakeHost(on, { cwd: '/w/app', dirs: ['/w/app'], git: CLEAN })
  let writes = 0
  on('state.set', (_, e, next) => {
    if (e.key === 'place') {
      writes += 1
    }
    return next(e)
  })
  await startSession($, host)
  await host.clock.advance(20000)

  expect(gitReads(host)).toBe(3)
  expect(writes).toBe(1)
})

test('a removed directory keeps its name and branch and loses its counts', async ($, on) => {
  const host = fakeHost(on, { cwd: '/w/app', dirs: ['/w/app'], git: { ...CLEAN, status: `${STATUS}? a.ts\n? b.ts\n` } })
  await startSession($, host)
  expect(await placeLine($)).toEqual(['⎇ app/feat/x', '+2'])

  host.dirs.delete('/w/app')
  await host.clock.advance(10000)
  expect(await placeLine($)).toEqual(['⎇ app/feat/x'])

  await host.clock.advance(10000)
  expect(await placeLine($)).toEqual(['⎇ app/feat/x'])
})

test('a removed directory takes no identity from a different one', async ($, on) => {
  const host = fakeHost(on, { cwd: '/w/app', dirs: ['/w/app'], git: CLEAN })
  await startSession($, host)
  expect(await placeLine($)).toEqual(['⎇ app/feat/x'])

  host.cwd = '/w/gone'
  await host.clock.advance(10000)
  expect(await placeLine($)).toEqual(['⌂ /w/gone'])
})

test('a trigger during a read starts one more read', async ($, on) => {
  const host = fakeHost(on, { cwd: '/w/app', dirs: ['/w/app'], git: CLEAN })
  await startSession($, host)
  host.runDelayMs = 1000
  // This one starts a read that waits on git, and the three after it arrive while it waits.
  await $.turn.complete(TURN)
  await $.turn.complete(TURN)
  await $.turn.complete(TURN)
  await $.turn.complete(TURN)
  await host.clock.advance(1000)
  await host.clock.advance(1000)

  // The start's read, the one that waited and one more.
  expect(gitReads(host)).toBe(3)
})

test('a directory change during a read outlasts a later trigger', async ($, on) => {
  const host = fakeHost(on, { cwd: '/w/app', dirs: ['/w/app', '/w/lib'], git: CLEAN })
  await startSession($, host)
  host.runDelayMs = 1000
  await $.turn.complete(TURN)
  await $.classic.CwdChanged({ new_cwd: '/w/lib', old_cwd: '/w/app' })
  await $.turn.complete(TURN)
  await host.clock.advance(1000)
  await host.clock.advance(1000)

  expect(await placeLine($)).toEqual(['⎇ lib/feat/x'])
})

test('a trunk whose name holds a slash is matched whole', async ($, on) => {
  const host = fakeHost(on, {
    cwd: '/w/app',
    files: {
      '/w/app/.git/config': '[remote "origin"]\n\turl = git@github.com:acme/app.git\n',
      '/w/app/.git/refs/remotes/origin/HEAD': 'ref: refs/remotes/origin/release/1.0\n',
    },
    git: { ...CLEAN, status: '# branch.head 1.0\n' },
  })
  await startSession($, host)
  expect(await spanColor($, '/1.0')).toBe('#bb9af7')

  host.git.status = '# branch.head release/1.0\n'
  await host.clock.advance(10000)
  expect(await spanColor($, '/release/1.0')).toBe('#9ece6a')
})

test('a tool call that changes files starts a read', async ($, on) => {
  const host = fakeHost(on, { cwd: '/w/app', dirs: ['/w/app'], git: CLEAN })
  await startSession($, host)
  host.git.status = `${STATUS}? a.ts\n`

  await $.tool.call({ file_path: '/w/app/a.ts', tool: 'Read' })
  await host.clock.settle()
  expect(await placeLine($)).toEqual(['⎇ app/feat/x'])

  await $.tool.call({ file_path: '/w/app/a.ts', new_string: 'b', old_string: 'a', tool: 'Edit' })
  await host.clock.settle()
  expect(await placeLine($)).toEqual(['⎇ app/feat/x', '+1'])
})

test('an agent\'s tool call reads the session\'s directory', async ($, on) => {
  const host = fakeHost(on, { cwd: '/w/app', dirs: ['/w/app', '/w/agent-tree'], git: CLEAN })
  await startSession($, host)
  const first = host.runs.length
  host.cwd = '/w/agent-tree'

  await $.tool.call({ agentId: 'a1', file_path: '/w/agent-tree/a.ts', new_string: 'b', old_string: 'a', tool: 'Edit' })
  await host.clock.settle()
  expect([...new Set(host.runs.slice(first).map(run => run.cwd))]).toEqual(['/w/app'])
})

test('a directory change of the main conversation reads the new directory', async ($, on) => {
  const host = fakeHost(on, { cwd: '/w/app', dirs: ['/w/app', '/w/lib'], git: CLEAN })
  await startSession($, host)

  await $.classic.CwdChanged({ agent_id: 'a1', new_cwd: '/w/lib', old_cwd: '/w/app' })
  await host.clock.settle()
  expect(await placeLine($)).toEqual(['⎇ app/feat/x'])

  await $.classic.CwdChanged({ new_cwd: '/w/lib', old_cwd: '/w/app' })
  await host.clock.settle()
  expect(await placeLine($)).toEqual(['⎇ lib/feat/x'])
})

test('a subdirectory of a checkout is no linked worktree', async ($, on) => {
  // From below the top directory git prints the git directory whole and the common directory relative to it.
  const host = fakeHost(on, {
    cwd: '/w/app/src',
    dirs: ['/w/app/src'],
    git: { ...CLEAN, dirs: '/w/app/.git\n../.git\n' },
  })
  await startSession($, host)
  expect(await placeLine($)).toEqual(['⎇ app/feat/x'])

  host.cwd = '/w/wt'
  host.dirs.add('/w/wt')
  host.git.dirs = '/w/app/.git/worktrees/wt\n/w/app/.git\n'
  await host.clock.advance(10000)
  expect(await placeLine($)).toEqual(['⎇ app/feat/x', 'gwt'])
})
