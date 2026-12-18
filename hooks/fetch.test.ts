import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { EnvFacts, UsageFacts, UsageRecord } from '../types/index.d.ts'
import type { FakeHost, HostOptions } from './testing.ts'
import { bandChips, fakeHost, rewrite, startSession } from './testing.ts'
import { storeKey } from './usage.ts'

const PROFILE = 'https://api.anthropic.com/api/oauth/profile'
const USAGE = 'https://api.anthropic.com/api/oauth/usage'
const CONFIG = '/home/u/.claude.json'
const BETA = { 'anthropic-beta': 'oauth-2025-04-20' }

const ACCOUNT_A = {
  status: 200,
  text: '{"account":{"uuid":"a","email":"a@example.com","has_claude_max":true},' +
    '"organization":{"uuid":"o-a","rate_limit_tier":"default_claude_max_20x"}}',
}
const ACCOUNT_B = {
  status: 200,
  text: '{"account":{"uuid":"b","email":"b@example.com","has_claude_max":true},' +
    '"organization":{"uuid":"o-b","rate_limit_tier":"default_claude_max_20x"}}',
}
const NO_ORGANIZATION = {
  status: 200,
  text: '{"account":{"uuid":"a","email":"a@example.com","has_claude_max":true}}',
}
const NO_ORGANIZATION_B = {
  status: 200,
  text: '{"account":{"uuid":"b","email":"b@example.com","has_claude_max":true}}',
}
const ORGANIZATION_1 = {
  status: 200,
  text: '{"account":{"uuid":"u-1","email":"u@example.com","has_claude_max":true},"organization":{"uuid":"o-1"}}',
}
const ORGANIZATION_2 = {
  status: 200,
  text: '{"account":{"uuid":"u-1","email":"u@example.com","has_claude_max":true},"organization":{"uuid":"o-2"}}',
}
// A profile and a config file whose values no other text of a state value holds.
const PERSON = {
  status: 200,
  text: '{"account":{"uuid":"acct-7f3","email":"person@example.com","has_claude_max":true},' +
    '"organization":{"uuid":"org-2c9","rate_limit_tier":"default_claude_max_20x"}}',
}
const USED_23 = { status: 200, text: '{"five_hour":{"utilization":23}}' }

// A session on the stock login of the account `a`.
const STOCK: HostOptions = {
  answers: { [PROFILE]: ACCOUNT_A, [USAGE]: USED_23 },
  credential: 'bearer',
  env: { HOME: '/home/u' },
  files: { [CONFIG]: '{"oauthAccount":{"accountUuid":"a","organizationUuid":"o-a"}}' },
}
const GATEWAY: HostOptions = { ...STOCK, env: { ANTHROPIC_BASE_URL: 'https://gw.example', HOME: '/home/u' } }
// The same login where the config file is missing, so its read fails.
const NO_CONFIG: HostOptions = { ...STOCK, files: {} }

// What a start on the stock API writes as its environment.
const STOCK_ENV: EnvFacts = {
  configPath: CONFIG,
  hasColor: true,
  hasTerminalLinks: false,
  home: '/home/u',
  isCustomEndpoint: false,
}

const LINE_ON = { options: { usage_line: true } }

// Thirty seconds after the clock's start.
const CLAIM = { backoffMs: null, body: null, failure: null, fetchedAt: null, nextAt: 1794996230000 }

const BEFORE_RELOAD: UsageFacts = {
  credential: 'bearer',
  generation: 7,
  profile: {
    backoffMs: null,
    failure: null,
    fetchedAt: 1794996100000,
    nextAt: 1794999700000,
    plan: 'max',
    tier: 'default_claude_max_20x',
  },
  usage: stored(80, 1794996190000),
}

function stored(percent: number, fetchedAt: number): UsageRecord {
  return {
    backoffMs: null,
    body: { fable: null, isSpendOff: false, session: { percent, resetsAt: null }, spend: null, week: null },
    failure: null,
    fetchedAt,
    nextAt: fetchedAt + 60000,
  }
}

function sent(host: FakeHost, url: string): number {
  return host.requests.filter(request => request.url === url).length
}

async function bandText($: Engine): Promise<string> {
  return (await bandChips($)).join('\n')
}

async function measureWindow($: Engine, kind: string, percentUsed: number): Promise<void> {
  const rateLimits = [{ kind, percentUsed }]

  await $.session.measure({ changed: ['rateLimits'], context: { window: 1000000 }, rateLimits })
}

// The usage state as the engine holds it: `first` from before the mod's start, then each value that the mod writes.
function keepUsage(on: On, first: UsageFacts): void {
  let held = first
  on('state.get', (_, e, next) => (e.key === 'usage' ? { value: { value: held, version: 0 } } : next(e)))
  on('state.set', (_, e, next) => {
    if (e.key === 'usage') {
      held = e.value
    }
    return next(e)
  })
}

test('a stock login sends the two requests with the handle', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)

  expect(host.requests).toEqual([
    { hasHandle: true, headers: BETA, method: 'GET', url: PROFILE },
    { hasHandle: true, headers: BETA, method: 'GET', url: USAGE },
  ])
})

test('the state holds no email and no id of the account', LINE_ON, async ($, on) => {
  const host = fakeHost(on, {
    ...STOCK,
    answers: { [PROFILE]: PERSON, [USAGE]: USED_23 },
    files: { [CONFIG]: '{"oauthAccount":{"accountUuid":"acct-7f3","organizationUuid":"org-2c9"}}' },
  })
  // Each value that the mod writes to the state, whatever its key.
  const writes: unknown[] = []
  on('state.set', (_, e, next) => {
    writes.push(e.value)
    return next(e)
  })
  await startSession($, host)
  const written = JSON.stringify(writes)

  expect(await bandText($)).toContain('person@example.com')
  expect(written).toContain('default_claude_max_20x')
  expect(written).not.toContain('person@example.com')
  expect(written).not.toContain('acct-7f3')
  expect(written).not.toContain('org-2c9')
})

test('no request leaves from a custom endpoint', LINE_ON, async ($, on) => {
  const host = fakeHost(on, GATEWAY)
  await startSession($, host)

  expect(host.requests).toEqual([])
})

test('no request leaves when the base URL cannot be read', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, unreadableEnv: ['ANTHROPIC_BASE_URL'] })
  await startSession($, host)

  expect(host.requests).toEqual([])
})

test('no request leaves on the environment of an earlier start', LINE_ON, async ($, on) => {
  const host = fakeHost(on, GATEWAY)
  // The state outlives a reload of the mod. It holds what a start on the stock API wrote, and the write of this
  // start's environment does not land.
  on('state.get', (_, e, next) => (e.key === 'env' ? { value: { value: STOCK_ENV, version: 0 } } : next(e)))
  on('state.set', (_, e, next) => (e.key === 'env' ? { value: { isSet: false, version: 0 } } : next(e)))
  await startSession($, host)

  expect(host.requests).toEqual([])
  expect(host.handleAsks).toBe(0)
})

test('a start behind a gateway empties the usage state of an earlier stock start', LINE_ON, async ($, on) => {
  const host = fakeHost(on, GATEWAY)
  // What the state holds: the facts of a stock start before a reload, then each value that the mod writes.
  let held: UsageFacts = BEFORE_RELOAD
  on('state.get', (_, e, next) => (e.key === 'usage' ? { value: { value: held, version: 0 } } : next(e)))
  on('state.set', (_, e, next) => {
    if (e.key === 'usage') {
      held = e.value
    }
    return next(e)
  })
  await startSession($, host)

  expect(held).toEqual({
    credential: 'none',
    generation: 0,
    profile: { backoffMs: null, failure: null, fetchedAt: null, nextAt: null, plan: null, tier: null },
    usage: null,
  })
})

test('the first round after a reload shows no figure of the earlier state', LINE_ON, async ($, on) => {
  // The round waits one second in its read of the config file, and then five seconds for the profile.
  const host = fakeHost(on, {
    ...STOCK,
    answers: { [PROFILE]: { ...ACCOUNT_A, delayMs: 5000 }, [USAGE]: USED_23 },
    readDelayMs: 1000,
  })
  keepUsage(on, BEFORE_RELOAD)
  await startSession($, host)
  // The state still holds the facts of the earlier start.
  const atStart = await bandText($)
  expect(atStart).not.toContain('5h:80%')
  expect(atStart).not.toContain('Max 20x')

  await host.clock.advance(1000)
  const during = await bandText($)
  expect(during).not.toContain('5h:80%')
  expect(during).not.toContain('Max 20x')

  await host.clock.advance(5000)
  const after = await bandText($)
  expect(sent(host, PROFILE)).toBe(1)
  expect(after).toContain('a@example.com')
  expect(after).toContain('5h:23%')
})

test('no request leaves for an API key', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, credential: 'api-key' })
  await startSession($, host)

  expect(host.requests).toEqual([])
})

test('a session on a custom endpoint asks for no handle and reads no config file', LINE_ON, async ($, on) => {
  const host = fakeHost(on, GATEWAY)
  await startSession($, host)

  expect(host.handleAsks).toBe(0)
  expect(host.reads).not.toContain(CONFIG)
})

test('a session with an API key reads no config file', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, credential: 'api-key' })
  await startSession($, host)

  expect(host.reads).not.toContain(CONFIG)
})

test('no request leaves with the line off', async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)

  expect(host.requests).toEqual([])
})

test('two rounds in one interval send one usage request', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  await host.clock.advance(10000)
  await host.clock.advance(40000)
  expect(sent(host, USAGE)).toBe(1)

  await host.clock.advance(10000)
  expect(sent(host, USAGE)).toBe(2)
})

test('a round inside the interval writes no usage', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  let writes = 0
  on('state.set', (_, e, next) => {
    if (e.key === 'usage') {
      writes += 1
    }
    return next(e)
  })
  await startSession($, host)
  const atStart = writes
  await host.clock.advance(30000)

  expect(atStart).toBeGreaterThan(0)
  expect(writes).toBe(atStart)
})

test('a tick during a slow round sends no second request', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, answers: { [PROFILE]: { ...ACCOUNT_A, delayMs: 15000 }, [USAGE]: USED_23 } })
  await startSession($, host)
  await host.clock.advance(15000)

  expect(sent(host, PROFILE)).toBe(1)
})

test('a claim in the store holds a second session back', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  host.store.set(storeKey('a/o-a'), CLAIM)
  await startSession($, host)

  expect(host.requests.map(request => request.url)).toEqual([PROFILE])
})

test('a failed answer keeps the numbers and waits', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  host.answers[USAGE] = { status: 500, text: '' }
  await host.clock.advance(60000)
  expect(await bandText($)).toContain('5h:23%')
  expect(await bandText($)).not.toContain('usage:500')
  await host.clock.advance(110000)
  expect(sent(host, USAGE)).toBe(2)

  host.answers[USAGE] = { headers: { 'retry-after': '30' }, status: 500, text: '' }
  await host.clock.advance(10000)
  expect(sent(host, USAGE)).toBe(3)
  await host.clock.advance(50000)
  expect(sent(host, USAGE)).toBe(3)
  await host.clock.advance(10000)
  expect(sent(host, USAGE)).toBe(4)
})

test('a body that is no usage counts as a failure', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  host.answers[USAGE] = { status: 200, text: '<html>' }
  await host.clock.advance(60000)
  expect(await bandText($)).toContain('5h:23%')
  await host.clock.advance(110000)
  expect(sent(host, USAGE)).toBe(2)

  await host.clock.advance(10000)
  expect(sent(host, USAGE)).toBe(3)
})

test('a session stores its numbers under its own account alone', LINE_ON, async ($, on) => {
  const host = fakeHost(on, {
    ...STOCK,
    answers: { [PROFILE]: ACCOUNT_B, [USAGE]: USED_23 },
    files: { [CONFIG]: '{"oauthAccount":{"accountUuid":"b","organizationUuid":"o-b"}}' },
  })
  host.store.set(storeKey('a/o-a'), stored(80, 1794996200000))
  await startSession($, host)

  expect(await bandText($)).toContain('5h:23%')
  expect(host.store.get(storeKey('a/o-a'))).toEqual(stored(80, 1794996200000))
  expect(host.store.get(storeKey('b/o-b'))).toMatchObject({ body: { session: { percent: 23 } } })
})

test('a login switch drops the numbers at once', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  const before = await bandText($)
  expect(before).toContain('5h:23%')
  expect(before).toContain('Max 20x')

  rewrite(host, CONFIG, '{"oauthAccount":{"accountUuid":"b","organizationUuid":"o-b"}}')
  host.answers[PROFILE] = { ...ACCOUNT_B, delayMs: 5000 }
  await host.clock.advance(10000)
  const after = await bandText($)
  expect(after).not.toContain('5h:23%')
  expect(after).not.toContain('Max 20x')
  await host.clock.advance(5000)
})

test('a login change in the config file empties the record of the earlier login', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  expect(host.store.get(storeKey('a/o-a'))).toMatchObject({ body: { session: { percent: 23 } } })
  // A second session's failed request left its backoff and its status beside the figures.
  host.store.set(storeKey('a/o-a'), { ...stored(23, 1794996200000), backoffMs: 120000, failure: 500 })

  rewrite(host, CONFIG, '{"oauthAccount":{"accountUuid":"b","organizationUuid":"o-b"}}')
  host.answers[PROFILE] = ACCOUNT_B
  await host.clock.advance(10000)
  expect(host.store.get(storeKey('a/o-a'))).toEqual({
    backoffMs: 120000, body: null, failure: 500, fetchedAt: null, nextAt: 1794996260000,
  })
})

test('a login change whose start over did not land shows no figure of the earlier login', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, answers: { [PROFILE]: { status: 500, text: '' }, [USAGE]: USED_23 } })
  // While the switch is on, the engine takes no write of the usage state.
  let isRefused = false
  on('state.set', (_, e, next) => (
    isRefused && e.key === 'usage' ? { value: { isSet: false, version: 0 } } : next(e)
  ))
  await startSession($, host)
  expect(await bandText($)).toContain('5h:23%')

  rewrite(host, CONFIG, '{"oauthAccount":{"accountUuid":"b","organizationUuid":"o-b"}}')
  host.answers[USAGE] = { status: 500, text: '' }
  isRefused = true
  await host.clock.advance(10000)
  isRefused = false
  await host.clock.advance(10000)
  expect(await bandText($)).not.toContain('5h:23%')
})

test('a login change drops the windows that the client measured', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  await measureWindow($, 'five_hour', 80)
  expect(await bandText($)).toContain('5h:80%')

  rewrite(host, CONFIG, '{"oauthAccount":{"accountUuid":"b","organizationUuid":"o-b"}}')
  host.answers[PROFILE] = ACCOUNT_B
  await host.clock.advance(10000)
  const after = await bandText($)
  expect(after).toContain('5h:23%')
  expect(after).not.toContain('5h:80%')
})

test('a round after a state write that did not land drops the measured windows', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, answers: { [PROFILE]: { status: 500, text: '' }, [USAGE]: USED_23 } })
  // While the switch is on, the engine takes no write of the usage state.
  let isRefused = false
  on('state.set', (_, e, next) => (
    isRefused && e.key === 'usage' ? { value: { isSet: false, version: 0 } } : next(e)
  ))
  await startSession($, host)
  host.answers[PROFILE] = ACCOUNT_A
  // The profile is asked again two minutes after its failure, and the write of its answer does not land.
  await host.clock.advance(110000)
  isRefused = true
  await host.clock.advance(10000)
  isRefused = false
  await measureWindow($, 'five_hour', 80)
  expect(await bandText($)).toContain('5h:80%')

  // The config file names the same login, and the next round shows the fetched window of the shared record.
  await host.clock.advance(10000)
  const after = await bandText($)
  expect(after).toContain('5h:23%')
  expect(after).not.toContain('5h:80%')
})

test('a change to an API key drops the windows of the subscription login', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  await measureWindow($, 'five_hour', 80)
  expect(await bandText($)).toContain('5h:80%')

  host.credential = 'api-key'
  await host.clock.advance(10000)
  expect(await bandText($)).not.toContain('5h:80%')
})

test('a change to an API key drops the windows of a round whose write did not land', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, credential: 'api-key' })
  // While the switch is on, the engine takes no write of the usage state.
  let isRefused = false
  on('state.set', (_, e, next) => (
    isRefused && e.key === 'usage' ? { value: { isSet: false, version: 0 } } : next(e)
  ))
  await startSession($, host)
  // The round of a subscription login, whose writes do not land, so the state still names the API key.
  host.credential = 'bearer'
  isRefused = true
  await host.clock.advance(10000)
  isRefused = false
  await measureWindow($, 'five_hour', 80)
  expect(await bandText($)).toContain('5h:80%')

  host.credential = 'api-key'
  await host.clock.advance(10000)
  expect(await bandText($)).not.toContain('5h:80%')
})

test('the first round keeps a window that the client measured before it', LINE_ON, async ($, on) => {
  // The round waits one second in its read of the config file, and the window arrives in that second.
  const host = fakeHost(on, { ...STOCK, readDelayMs: 1000, usage: null })
  await startSession($, host)
  await measureWindow($, 'five_hour', 80)
  await host.clock.advance(1000)

  expect(await bandText($)).toContain('5h:80%')
})

test('the first round after a reload keeps a window that the client measured during it', LINE_ON, async ($, on) => {
  // The round waits one second in its read of the config file, and the window arrives in that second.
  const host = fakeHost(on, { ...STOCK, readDelayMs: 1000, usage: null })
  keepUsage(on, BEFORE_RELOAD)
  await startSession($, host)
  await measureWindow($, 'five_hour', 45)
  await host.clock.advance(1000)

  expect(await bandText($)).toContain('5h:45%')
})

test('a start drops a window that the state held before it', LINE_ON, async ($, on) => {
  // The start's own read of the windows has no answer, so nothing measures a window after the start.
  const host = fakeHost(on, { ...STOCK, usage: null })
  await measureWindow($, 'five_hour', 45)
  await startSession($, host)
  const after = await bandText($)

  expect(after).toContain('5h:23%')
  expect(after).not.toContain('5h:45%')
})

test('a profile that names a second account drops the first one\'s numbers', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  // The profile is asked again one hour after the first round.
  await host.clock.advance(3590000)
  expect(await bandText($)).toContain('5h:23%')

  host.answers[PROFILE] = ACCOUNT_B
  host.answers[USAGE] = { ...USED_23, delayMs: 5000 }
  await host.clock.advance(10000)
  const during = await bandText($)
  expect(during).toContain('b@example.com')
  expect(during).not.toContain('5h:23%')
  await host.clock.advance(5000)
})

test('a profile answer of a second login empties the record of the earlier login', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  // The profile is asked again one hour after the first round.
  await host.clock.advance(3590000)
  expect(host.store.get(storeKey('a/o-a'))).toMatchObject({ body: { session: { percent: 23 } } })

  host.answers[PROFILE] = ACCOUNT_B
  await host.clock.advance(10000)
  expect(host.store.get(storeKey('a/o-a'))).toMatchObject({ body: null, fetchedAt: null })
})

test('a profile answer with no key empties the record of the earlier login', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  // The profile is asked again one hour after the first round.
  await host.clock.advance(3590000)
  expect(host.store.get(storeKey('a/o-a'))).toMatchObject({ body: { session: { percent: 23 } } })

  // The answer names no organization, so it gives no key.
  host.answers[PROFILE] = NO_ORGANIZATION
  await host.clock.advance(10000)
  expect(host.store.get(storeKey('a/o-a'))).toMatchObject({ body: null, fetchedAt: null })
})

test('a profile answer whose write did not land shows no email of it', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  // While the switch is on, the engine takes no write of the usage state.
  let isRefused = false
  on('state.set', (_, e, next) => (
    isRefused && e.key === 'usage' ? { value: { isSet: false, version: 0 } } : next(e)
  ))
  await startSession($, host)
  // The profile is asked again one hour after the first round.
  await host.clock.advance(3590000)
  host.answers[PROFILE] = ACCOUNT_B
  isRefused = true
  await host.clock.advance(10000)
  expect(await bandText($)).not.toContain('b@example.com')

  isRefused = false
  await host.clock.advance(10000)
  const after = await bandText($)
  expect(after).toContain('b@example.com')
  expect(after).toContain('5h:23%')
})

test('two organizations of one account keep two records', LINE_ON, async ($, on) => {
  const host = fakeHost(on, {
    ...STOCK,
    answers: { [PROFILE]: ORGANIZATION_2, [USAGE]: USED_23 },
    files: { [CONFIG]: '{"oauthAccount":{"accountUuid":"u-1","organizationUuid":"o-2"}}' },
  })
  host.store.set(storeKey('u-1/o-1'), stored(80, 1794996200000))
  await startSession($, host)

  expect(await bandText($)).toContain('5h:23%')
  expect(host.store.get(storeKey('u-1/o-1'))).toEqual(stored(80, 1794996200000))
  expect(host.store.get(storeKey('u-1/o-2'))).toMatchObject({ body: { session: { percent: 23 } } })
})

test('a login to a different organization of the account drops the numbers', LINE_ON, async ($, on) => {
  const host = fakeHost(on, {
    ...STOCK,
    answers: { [PROFILE]: ORGANIZATION_1, [USAGE]: USED_23 },
    files: { [CONFIG]: '{"oauthAccount":{"accountUuid":"u-1","organizationUuid":"o-1"}}' },
  })
  await startSession($, host)
  expect(await bandText($)).toContain('5h:23%')

  rewrite(host, CONFIG, '{"oauthAccount":{"accountUuid":"u-1","organizationUuid":"o-2"}}')
  host.answers[PROFILE] = { ...ORGANIZATION_2, delayMs: 5000 }
  await host.clock.advance(10000)
  expect(await bandText($)).not.toContain('5h:23%')
  await host.clock.advance(5000)
})

test('a config file with no account that is gone counts as a login change', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, files: { [CONFIG]: '{}' } })
  await startSession($, host)
  delete host.files[CONFIG]
  await host.clock.advance(10000)

  expect(sent(host, PROFILE)).toBe(2)
})

test('a config file that did not change is read one time', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  await host.clock.advance(20000)

  expect(host.reads.filter(path => path === CONFIG)).toEqual([CONFIG])
})

test('a config file that is no JSON object and did not change is read one time', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, files: { [CONFIG]: '{"oauthAccount":' } })
  await startSession($, host)
  await host.clock.advance(20000)

  expect(host.reads.filter(path => path === CONFIG)).toEqual([CONFIG])
})

test('a config file of a new size and the same change time is read again', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  // The ids of `b` have the length of those of `a`, so a further field gives the text its new size.
  host.files[CONFIG] = '{"oauthAccount":{"accountUuid":"b","organizationUuid":"o-b"},"theme":"dark"}'
  host.answers[PROFILE] = ACCOUNT_B
  await host.clock.advance(10000)

  expect(sent(host, PROFILE)).toBe(2)
})

test('a config file that is back after a round without it is read again', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  delete host.files[CONFIG]
  await host.clock.advance(10000)
  // Put back with no rewrite, so the file has the size and the change time of the first read.
  host.files[CONFIG] = '{"oauthAccount":{"accountUuid":"a","organizationUuid":"o-a"}}'
  await host.clock.advance(10000)

  expect(host.reads.filter(path => path === CONFIG)).toEqual([CONFIG, CONFIG])
})

test('a second rewrite inside the same tick of the file clock is read', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, readDelayMs: 1500 })
  await startSession($, host)
  await host.clock.advance(9000)
  rewrite(host, CONFIG, '{"oauthAccount":{"accountUuid":"b","organizationUuid":"o-b"}}')
  host.answers[PROFILE] = ACCOUNT_B
  // This round starts its read one second after the file's change time and ends it 2.5 seconds after that time.
  await host.clock.advance(3000)
  expect(sent(host, PROFILE)).toBe(2)

  // A third login in a text of the same size, with the change time of the second.
  host.files[CONFIG] = '{"oauthAccount":{"accountUuid":"c","organizationUuid":"o-c"}}'
  await host.clock.advance(10000)
  expect(sent(host, PROFILE)).toBe(3)
})

// A config file of five megabytes that names its account at the end, in the second part of a read.
function largeConfig(accountId: string, organizationId: string): string {
  const pad = 'x'.repeat(5242880)

  return `{"pad":"${pad}","oauthAccount":{"accountUuid":"${accountId}","organizationUuid":"${organizationId}"}}`
}

test('a config file above 32 MiB is not read', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, files: { [CONFIG]: 'x'.repeat(33554433) } })
  await startSession($, host)

  expect(host.reads).not.toContain(CONFIG)
  expect([...host.store.keys()]).toEqual([])
})

test('a round whose config file changed during the read asks no route', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, files: { [CONFIG]: largeConfig('a', 'o-a') } })
  await startSession($, host)
  await host.clock.advance(50000)
  rewrite(host, CONFIG, largeConfig('b', 'o-b'))
  host.answers[PROFILE] = ACCOUNT_B
  // The file changes one more time after the first part that the next round reads of it.
  let isArmed = true
  host.afterRead = path => {
    if (isArmed && path === CONFIG) {
      isArmed = false
      rewrite(host, CONFIG, largeConfig('b', 'o-b'))
    }
  }
  // The usage route is due in this round, one interval after the first fetch.
  await host.clock.advance(10000)
  expect(host.requests.length).toBe(2)
  // The round that read two versions of the file left the record of the earlier login with its first fetch.
  expect(host.store.get(storeKey('a/o-a'))).toMatchObject({ fetchedAt: 1794996200000 })

  await host.clock.advance(10000)
  expect(sent(host, PROFILE)).toBe(2)
  // The new login has a record of its own.
  expect(host.store.get(storeKey('b/o-b'))).toMatchObject({ body: { session: { percent: 23 } } })
})

// A config file of five megabytes whose account id lies in the first part of a read and its organization id in the
// second.
function splitConfig(accountId: string, organizationId: string): string {
  const pad = 'x'.repeat(5242880)

  return `{"oauthAccount":{"accountUuid":"${accountId}","pad":"${pad}","organizationUuid":"${organizationId}"}}`
}

test('a round whose config file changed between two parts inside one tick asks no route', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  // Written as the session starts, so the first round reads the file inside the 2 seconds after its change time.
  rewrite(host, CONFIG, splitConfig('a', 'o-a'))
  // A second login in a text of the same size takes the file's place after the first part, with no new change time.
  let isArmed = true
  host.afterRead = path => {
    if (isArmed && path === CONFIG) {
      isArmed = false
      host.files[CONFIG] = splitConfig('b', 'o-b')
    }
  }
  await startSession($, host)

  expect(host.requests).toEqual([])
})

test('a round whose config file in parts held still inside one tick asks its routes', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  // Written as the session starts, so the first round reads the file inside the 2 seconds after its change time.
  rewrite(host, CONFIG, splitConfig('a', 'o-a'))
  await startSession($, host)

  expect(host.requests.map(request => request.url)).toEqual([PROFILE, USAGE])
})

test('a config file that names no account shares no record', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, files: { [CONFIG]: '{}' } })
  await startSession($, host)
  await host.clock.advance(60000)

  expect(await bandText($)).toContain('5h:23%')
  expect([...host.store.keys()]).toEqual([])
})

test('a config file that is no JSON counts as not read', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, files: { [CONFIG]: '{"oauthAccount":' } })
  await startSession($, host)

  expect(await bandText($)).toContain('5h:23%')
  // The usage route is due again one interval after the first fetch, and that round takes its read from the cache.
  await host.clock.advance(60000)
  expect([...host.store.keys()]).toEqual([])

  // A file that was not read and is then gone is no login change, so the profile waits for its next try.
  delete host.files[CONFIG]
  await host.clock.advance(10000)
  expect(sent(host, PROFILE)).toBe(2)
})

test('a session with no identity keeps its numbers to itself', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, answers: { [PROFILE]: { status: 500, text: '' }, [USAGE]: USED_23 } })
  await startSession($, host)

  expect(await bandText($)).toContain('5h:23%')
  expect([...host.store.keys()]).toEqual([])
})

test('numbers fetched with no identity outlast the first round with a key', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, answers: { [PROFILE]: { status: 500, text: '' }, [USAGE]: USED_23 } })
  await startSession($, host)
  expect(await bandText($)).toContain('5h:23%')

  host.answers[PROFILE] = ACCOUNT_A
  host.answers[USAGE] = { status: 500, text: '' }
  // The profile is asked again two minutes after its failure.
  await host.clock.advance(120000)
  const after = await bandText($)
  expect(after).toContain('a@example.com')
  expect(after).toContain('5h:23%')
})

test('figures fetched before the first profile answer stay out of the shared record', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, answers: { [PROFILE]: { status: 500, text: '' }, [USAGE]: USED_23 } })
  await startSession($, host)
  host.answers[PROFILE] = ACCOUNT_A
  host.answers[USAGE] = { status: 500, text: '' }
  // The usage route fails after one minute. The profile answers after two, and the usage route fails again after three,
  // in the first round with a key that finds the record due.
  await host.clock.advance(180000)

  expect(await bandText($)).toContain('5h:23%')
  expect(host.store.get(storeKey('a/o-a'))).toMatchObject({ body: null, failure: 500, fetchedAt: null })
})

test('a failed request keeps the stored figures in the shared record', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  host.answers[USAGE] = { status: 500, text: '' }
  // The usage route is due one interval after the first fetch, and that request fails.
  await host.clock.advance(60000)

  expect(host.store.get(storeKey('a/o-a'))).toMatchObject({
    body: { session: { percent: 23 } }, failure: 500, fetchedAt: 1794996200000,
  })
})

test('a failed request puts back no figures that left the record during the request', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  host.answers[USAGE] = { delayMs: 5000, status: 500, text: '' }
  // The usage route is due one interval after the first fetch, and its request is under way for 5 seconds.
  await host.clock.advance(60000)

  // A second session empties the record, as it does when it sees a switch of its login.
  host.store.set(storeKey('a/o-a'), {
    backoffMs: null, body: null, failure: null, fetchedAt: null, nextAt: 1794996320000,
  })
  await host.clock.advance(5000)
  expect(host.store.get(storeKey('a/o-a'))).toMatchObject({ body: null, failure: 500, fetchedAt: null })
})

test('a second failure in a row waits four minutes under a shared record', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, answers: { [PROFILE]: ACCOUNT_A, [USAGE]: { status: 500, text: '' } } })
  await startSession($, host)
  // The first failure waits two minutes, so the second request leaves at 120 seconds and the third at 360.
  await host.clock.advance(350000)
  expect(sent(host, USAGE)).toBe(2)

  await host.clock.advance(10000)
  expect(sent(host, USAGE)).toBe(3)
})

test('numbers fetched with no identity outlast a stored record with no body', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, answers: { [PROFILE]: { status: 500, text: '' }, [USAGE]: USED_23 } })
  await startSession($, host)
  expect(await bandText($)).toContain('5h:23%')

  // A second session's failed request under the key of this session's profile, with its next try three minutes after
  // the clock's start.
  host.store.set(storeKey('a/o-a'), {
    backoffMs: 120000, body: null, failure: 403, fetchedAt: null, nextAt: 1794996380000,
  })
  host.answers[PROFILE] = ACCOUNT_A
  // The profile is asked again two minutes after its failure.
  await host.clock.advance(120000)
  const after = await bandText($)
  expect(after).toContain('5h:23%')
  expect(after).not.toContain('usage:403')
})

test('a profile that names no organization keeps the numbers in the session', LINE_ON, async ($, on) => {
  // With a config file that names the account alone, a key that fell back to the account id would equal the file's id,
  // and the round would write a record.
  const host = fakeHost(on, {
    ...STOCK,
    answers: { [PROFILE]: NO_ORGANIZATION, [USAGE]: USED_23 },
    files: { [CONFIG]: '{"oauthAccount":{"accountUuid":"a"}}' },
  })
  await startSession($, host)

  expect(await bandText($)).toContain('5h:23%')
  expect([...host.store.keys()]).toEqual([])
})

test('a session that cannot read the config file leaves the store empty', LINE_ON, async ($, on) => {
  const host = fakeHost(on, NO_CONFIG)
  await startSession($, host)

  expect(await bandText($)).toContain('5h:23%')
  expect([...host.store.keys()]).toEqual([])
})

test('a session that cannot read the config file takes no record from the store', LINE_ON, async ($, on) => {
  const host = fakeHost(on, NO_CONFIG)
  // A second session's record under the key of this session's profile, fetched as the clock started.
  host.store.set(storeKey('a/o-a'), stored(80, 1794996200000))
  await startSession($, host)

  expect(await bandText($)).toContain('5h:23%')
})

test('a profile of a different login than the config file\'s shares no record', LINE_ON, async ($, on) => {
  // The handle belongs to the second organization of the account, and the config file still names the first.
  const host = fakeHost(on, {
    ...STOCK,
    answers: { [PROFILE]: ORGANIZATION_2, [USAGE]: USED_23 },
    files: { [CONFIG]: '{"oauthAccount":{"accountUuid":"u-1","organizationUuid":"o-1"}}' },
  })
  // A second session's record under the key of this session's profile, fetched as the clock started.
  host.store.set(storeKey('u-1/o-2'), stored(80, 1794996200000))
  await startSession($, host)

  expect(await bandText($)).toContain('5h:23%')
  expect([...host.store.keys()]).toEqual([storeKey('u-1/o-2')])
})

test('a login change empties no record under a key that the config file did not confirm', LINE_ON, async ($, on) => {
  // The profile names the account `b` while the config file still names `a`, so the session shares nothing.
  const host = fakeHost(on, { ...STOCK, answers: { [PROFILE]: ACCOUNT_B, [USAGE]: USED_23 } })
  // A second session's record of the account `b`, fetched as the clock started.
  host.store.set(storeKey('b/o-b'), stored(80, 1794996200000))
  await startSession($, host)

  rewrite(host, CONFIG, '{"oauthAccount":{"accountUuid":"b","organizationUuid":"o-b"}}')
  await host.clock.advance(10000)
  expect(host.store.get(storeKey('b/o-b'))).toEqual(stored(80, 1794996200000))
})

test('a new email under the same key keeps the figures of the shared record', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  // The profile is asked again one hour after the first round.
  await host.clock.advance(3590000)

  host.answers[PROFILE] = {
    status: 200,
    text: '{"account":{"uuid":"a","email":"new@example.com","has_claude_max":true},' +
      '"organization":{"uuid":"o-a","rate_limit_tier":"default_claude_max_20x"}}',
  }
  host.answers[USAGE] = { status: 500, text: '' }
  await host.clock.advance(10000)
  expect(await bandText($)).toContain('5h:23%')
})

test('a store that refuses the read of the earlier record still starts the round over', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  expect(await bandText($)).toContain('5h:23%')

  // The first store read of the next round is the read of the earlier login's record.
  host.refusedStoreReads = 1
  rewrite(host, CONFIG, '{"oauthAccount":{"accountUuid":"b","organizationUuid":"o-b"}}')
  host.answers[PROFILE] = ACCOUNT_B
  host.answers[USAGE] = { status: 200, text: '{"five_hour":{"utilization":57}}' }
  await host.clock.advance(10000)
  expect(await bandText($)).toContain('5h:57%')
})

test('a store that refuses the write of the earlier record still starts the round over', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  expect(await bandText($)).toContain('5h:23%')

  // The first store write of the next round is the one that empties the earlier login's record.
  host.refusedStoreWrites = 1
  rewrite(host, CONFIG, '{"oauthAccount":{"accountUuid":"b","organizationUuid":"o-b"}}')
  host.answers[PROFILE] = ACCOUNT_B
  host.answers[USAGE] = { status: 200, text: '{"five_hour":{"utilization":57}}' }
  await host.clock.advance(10000)
  expect(await bandText($)).toContain('5h:57%')
})

test('a login change whose state write rejects still empties the earlier record', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  // While the switch is on, each write of the usage state rejects.
  let isRejected = false
  on('state.set', (_, e, next) => {
    if (isRejected && e.key === 'usage') {
      return { deny: 'no write' }
    }
    return next(e)
  })
  await startSession($, host)

  rewrite(host, CONFIG, '{"oauthAccount":{"accountUuid":"b","organizationUuid":"o-b"}}')
  isRejected = true
  await host.clock.advance(10000)
  expect(host.store.get(storeKey('a/o-a'))).toMatchObject({ body: null, fetchedAt: null })
})

test('a second login whose state write rejects still empties the earlier record', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  // While the switch is on, each write of the usage state rejects.
  let isRejected = false
  on('state.set', (_, e, next) => {
    if (isRejected && e.key === 'usage') {
      return { deny: 'no write' }
    }
    return next(e)
  })
  await startSession($, host)
  // The profile is asked again one hour after the first round.
  await host.clock.advance(3590000)

  host.answers[PROFILE] = ACCOUNT_B
  isRejected = true
  await host.clock.advance(10000)
  expect(host.store.get(storeKey('a/o-a'))).toMatchObject({ body: null, fetchedAt: null })
})

test('a profile that the config file does not confirm is asked again after each interval', LINE_ON, async ($, on) => {
  // The config file names a second account in the organization of the profile.
  const host = fakeHost(on, {
    ...STOCK,
    answers: { [PROFILE]: ORGANIZATION_1, [USAGE]: USED_23 },
    files: { [CONFIG]: '{"oauthAccount":{"accountUuid":"u-2","organizationUuid":"o-1"}}' },
  })
  await startSession($, host)
  await host.clock.advance(50000)
  expect(sent(host, PROFILE)).toBe(1)

  await host.clock.advance(10000)
  expect(sent(host, PROFILE)).toBe(2)
})

test('a session that cannot read the config file asks for the profile after each interval', LINE_ON, async ($, on) => {
  const host = fakeHost(on, NO_CONFIG)
  await startSession($, host)
  await host.clock.advance(50000)
  expect(sent(host, PROFILE)).toBe(1)

  await host.clock.advance(10000)
  expect(sent(host, PROFILE)).toBe(2)
})

test('a session that reads the config file keeps its profile through an interval', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  await host.clock.advance(60000)

  expect(sent(host, PROFILE)).toBe(1)
})

test('with no config file and an interval above one hour the profile lives for one hour', {
  options: { usage_fetch_interval_seconds: 7200, usage_line: true },
}, async ($, on) => {
  const host = fakeHost(on, NO_CONFIG)
  await startSession($, host)
  await host.clock.advance(3590000)
  expect(sent(host, PROFILE)).toBe(1)

  await host.clock.advance(10000)
  expect(sent(host, PROFILE)).toBe(2)
})

test('an interval above one hour holds the usage request of a session with no config file', {
  options: { usage_fetch_interval_seconds: 7200, usage_line: true },
}, async ($, on) => {
  const host = fakeHost(on, NO_CONFIG)
  await startSession($, host)
  await host.clock.advance(30000)

  expect(sent(host, USAGE)).toBe(1)
})

test('an interval above one hour holds the usage request of a session that shares its record', {
  options: { usage_fetch_interval_seconds: 7200, usage_line: true },
}, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  await host.clock.advance(30000)

  expect(sent(host, USAGE)).toBe(1)
})

test('a second email with no organization id drops the first one\'s numbers', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...NO_CONFIG, answers: { [PROFILE]: NO_ORGANIZATION, [USAGE]: USED_23 } })
  await startSession($, host)
  // With no config file the profile is asked again one interval after the first round.
  await host.clock.advance(50000)
  expect(await bandText($)).toContain('5h:23%')

  host.answers[PROFILE] = NO_ORGANIZATION_B
  host.answers[USAGE] = { ...USED_23, delayMs: 5000 }
  await host.clock.advance(10000)
  const during = await bandText($)
  expect(during).toContain('b@example.com')
  expect(during).not.toContain('5h:23%')
  await host.clock.advance(5000)
})

test('a profile that names a second login drops the windows that the client measured', LINE_ON, async ($, on) => {
  const host = fakeHost(on, NO_CONFIG)
  await startSession($, host)
  await measureWindow($, 'five_hour', 80)
  // With no config file the profile is asked again after one interval. This answer names the same login.
  await host.clock.advance(60000)
  expect(await bandText($)).toContain('5h:80%')

  host.answers[PROFILE] = ACCOUNT_B
  host.answers[USAGE] = { status: 200, text: '{"five_hour":{"utilization":45}}' }
  await host.clock.advance(60000)
  const after = await bandText($)
  expect(after).toContain('b@example.com')
  expect(after).toContain('5h:45%')
  expect(after).not.toContain('5h:80%')
})

test('a newer stored answer wins over this session\'s late one', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, answers: { [PROFILE]: ACCOUNT_A, [USAGE]: { ...USED_23, delayMs: 5000 } } })
  await startSession($, host)
  // A second session's answer, one second after this session sent its request.
  host.store.set(storeKey('a/o-a'), stored(40, 1794996201000))
  await host.clock.advance(5000)

  expect(host.store.get(storeKey('a/o-a'))).toEqual(stored(40, 1794996201000))
})

test('a stored answer that started first outlasts this session\'s failed request', LINE_ON, async ($, on) => {
  const host = fakeHost(on, {
    ...STOCK,
    answers: { [PROFILE]: ACCOUNT_A, [USAGE]: { delayMs: 5000, status: 500, text: '' } },
  })
  await startSession($, host)
  // A second session's answer to a request that it sent one second before this session sent its own.
  host.store.set(storeKey('a/o-a'), stored(40, 1794996199000))
  await host.clock.advance(5000)

  expect(host.store.get(storeKey('a/o-a'))).toEqual(stored(40, 1794996199000))
})

test('a clock that went back does not discard this session\'s answers', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  // The stored fetch time lies three hours after the present, as it does once the machine's time has moved backwards.
  host.store.set(storeKey('a/o-a'), stored(80, 1795007000000))
  await startSession($, host)

  expect(sent(host, USAGE)).toBe(1)
  expect(await bandText($)).toContain('5h:23%')
  expect(host.store.get(storeKey('a/o-a'))).toMatchObject({ body: { session: { percent: 23 } } })
})

test('a request with no answer ends as a failed one', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, answers: { [PROFILE]: ACCOUNT_A, [USAGE]: { ...USED_23, delayMs: 40000 } } })
  await startSession($, host)
  // The answer of 23 comes ten seconds after the limit of 30 seconds ran out.
  await host.clock.advance(40000)
  expect(await bandText($)).not.toContain('5h:23%')
  expect(host.store.get(storeKey('a/o-a'))).toMatchObject({ body: null })
  expect(await bandChips($)).toContain('usage:failed')
  // The failure at 30 seconds waits two minutes.
  await host.clock.advance(100000)
  expect(sent(host, USAGE)).toBe(1)

  host.answers[USAGE] = USED_23
  await host.clock.advance(10000)
  expect(sent(host, USAGE)).toBe(2)
})

test('a usage route that fails from the start shows its status until a good answer', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, answers: { [PROFILE]: ACCOUNT_A, [USAGE]: { status: 403, text: '' } } })
  await startSession($, host)
  expect(await bandChips($)).toContain('usage:403')

  host.answers[USAGE] = USED_23
  // The failure waits two minutes.
  await host.clock.advance(120000)
  const after = await bandText($)
  expect(after).toContain('5h:23%')
  expect(after).not.toContain('usage:403')
  expect(host.store.get(storeKey('a/o-a'))).toMatchObject({ failure: null })
})

test('a profile route that fails from the start shows its status beside the figures', LINE_ON, async ($, on) => {
  const host = fakeHost(on, { ...STOCK, answers: { [PROFILE]: { status: 401, text: '' }, [USAGE]: USED_23 } })
  await startSession($, host)
  const chips = await bandChips($)

  expect(chips).toContain('⌁ 5h:23%')
  expect(chips).toContain('profile:401')
})

test('a failure chip stays while the next request is under way', LINE_ON, async ($, on) => {
  const host = fakeHost(on, {
    ...STOCK,
    answers: { [PROFILE]: { status: 500, text: '' }, [USAGE]: { status: 503, text: '' } },
  })
  await startSession($, host)
  host.answers[USAGE] = { delayMs: 5000, status: 503, text: '' }
  // The failure waits two minutes.
  await host.clock.advance(120000)
  expect(await bandText($)).toContain('usage:503')
  await host.clock.advance(5000)
})

test('a profile route that fails after a good answer keeps the plan alone', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  host.answers[PROFILE] = { status: 500, text: '' }
  // The profile is asked again one hour after the first round.
  await host.clock.advance(3600000)
  const after = await bandText($)
  expect(after).toContain('Max 20x')
  expect(after).not.toContain('profile:500')
})

test('an API key session shows no fetched chip', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  await startSession($, host)
  expect(await bandText($)).toContain('Max 20x')

  host.credential = 'api-key'
  await host.clock.advance(10000)
  // The round that meets the new credential drops each window measured before it, so this one comes after.
  await measureWindow($, 'five_hour', 23)
  const after = await bandText($)
  expect(after).toContain('5h:23%')
  expect(after).not.toContain('Max 20x')
})

test('a session with the line off leaves the shared record alone', async ($, on) => {
  const host = fakeHost(on, STOCK)
  host.store.set(storeKey('a/o-a'), CLAIM)
  // The state of a session that fetched for the account `a` before a reload that turned the option off. Each later
  // read gets the state as the mod wrote it.
  let isSeeded = false
  on('state.get', (_, e, next) => {
    if (isSeeded || e.plugin !== 'statusline-mod' || e.key !== 'usage') {
      return next(e)
    }
    isSeeded = true
    return { value: { value: BEFORE_RELOAD, version: 0 } }
  })
  await startSession($, host)

  expect(isSeeded).toBe(true)
  expect(host.store.get(storeKey('a/o-a'))).toEqual(CLAIM)
})

test('the engine\'s windows open the line on a custom endpoint', LINE_ON, async ($, on) => {
  const host = fakeHost(on, GATEWAY)
  await startSession($, host)
  await measureWindow($, 'five_hour', 23)
  expect(await bandChips($)).toContain('⌁ 5h:23%')

  await measureWindow($, 'spend_limit', 23)
  expect(await bandText($)).not.toContain('⌁')
})

test('the account chip stays hidden until a read of the layout lands', LINE_ON, async ($, on) => {
  const host = fakeHost(on, STOCK)
  host.refusedLayoutReads = 1
  await startSession($, host)
  // The figure shows that the round of the start has ended, so its email would be on the band by now.
  const atStart = await bandText($)
  expect(atStart).toContain('5h:23%')
  expect(atStart).not.toContain('a@example.com')

  await host.clock.advance(10000)
  expect(await bandText($)).toContain('a@example.com')
})
