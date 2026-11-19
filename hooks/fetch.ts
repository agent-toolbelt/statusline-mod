import type { EngineInterface, HttpResponse } from 'claude-code'

import type { Credential, EnvFacts, UsageFacts, UsageRecord } from '../types/index.d.ts'
import { nonEmptyText, object, parseJson } from './json.ts'
import type { Options } from './options.ts'
import { readUsage, updateSession, writeUsage } from './state.ts'
import {
  EMPTY_USAGE, isDue, nextBackoffMs, parseProfile, parseUsage, readRecord, retryAfterMs, storeKey,
} from './usage.ts'

const ONE_HOUR = 3600000
const CLAIM_MS = 60000
const ANSWER_LIMIT_MS = 30000

// Two rounds at once would ask the profile route twice and write the state out of order.
let isRunning = false

type LoginRead = { id: string | null; isRead: boolean }

// The login that the usage state belongs to: the email and the key of the last profile answer, and the last read of
// the config file. Each installed mod reads the state with one call, so these stay in this module's memory. The
// generation names the state that the memory describes. A reload empties the memory and keeps the state.
type LoginMemory = { email: string | null; generation: number; key: string | null; read: LoginRead }

let memory: LoginMemory | null = null

// After a reload, or after a write that did not land, the memory describes no state, and the state's facts can be a
// different login's.
function memoryOf(facts: UsageFacts): LoginMemory | null {
  return memory !== null && memory.generation === facts.generation ? memory : null
}

export function accountOf(facts: UsageFacts): { email: string | null } | null {
  const held = memoryOf(facts)

  return held === null ? null : { email: held.email }
}

function isEmpty(facts: UsageFacts): boolean {
  const { profile } = facts

  return facts.credential === 'none' && facts.generation === 0 && facts.usage === null &&
    profile.backoffMs === null && profile.fetchedAt === null && profile.nextAt === null && profile.plan === null &&
    profile.tier === null
}

// The file holds much more of the person's data, an API key among it, and only the two ids may leave here, as a sign
// of a login switch. A login to a second organization of the same account changes the organization id alone. A read
// that failed gives no id either, but it says nothing of the login, so the round can tell it from a file that names
// no account.
async function readLoginId($: EngineInterface, configPath: string | null): Promise<LoginRead> {
  const text = configPath === null ? null : await $.fs.read(configPath).catch(() => null)
  if (text === null) {
    return { id: null, isRead: false }
  }
  const login = object(parseJson(text))?.['oauthAccount']
  const accountId = nonEmptyText(object(login)?.['accountUuid'])
  const organizationId = nonEmptyText(object(login)?.['organizationUuid'])
  const id = accountId === null || organizationId === null ? accountId : `${accountId}/${organizationId}`

  return { id, isRead: true }
}

// Built apart from the request, so the timer's closure holds no handle.
function answerLimit($: EngineInterface): { reached: Promise<null>; stop: () => void } {
  let reach: (value: null) => void = () => undefined
  const reached = new Promise<null>(resolve => {
    reach = resolve
  })
  const timer = $.clock.after(ANSWER_LIMIT_MS, () => reach(null))

  return { reached, stop: () => timer.cancel() }
}

// The mod API names no time limit for a request, and one that never settles would hold back each later round. A
// request that carries the handle goes to api.anthropic.com alone, so each call spells its address as a literal.
async function send($: EngineInterface, route: 'profile' | 'usage', handle: string): Promise<HttpResponse | null> {
  const limit = answerLimit($)
  const init = { auth: handle, headers: { 'anthropic-beta': 'oauth-2025-04-20' }, method: 'GET' }
  const request = route === 'profile'
    ? $.http.fetch('https://api.anthropic.com/api/oauth/profile', init)
    : $.http.fetch('https://api.anthropic.com/api/oauth/usage', init)
  const answer = await Promise.race([request.catch(() => null), limit.reached])
  limit.stop()

  return answer
}

// A server's wait gives the time of the next try and says nothing about the outage, so the backoff keeps its length
// for the next failure. Each wait counts from the failure, so a request that ran into the limit still waits in full.
function booked(
  backoffMs: number | null, answer: HttpResponse | null, now: number,
): { backoffMs: number | null; nextAt: number } {
  const wait = retryAfterMs(answer?.headers['retry-after'] ?? null, now)
  if (wait !== null) {
    return { backoffMs, nextAt: now + wait }
  }
  const step = nextBackoffMs(backoffMs)

  return { backoffMs: step, nextAt: now + step }
}

// The windows that the client measured belong to the login of their measure, and the band prefers them to the
// fetched ones. An idle session gets no new measure, so they leave with their login, ahead of the write that shows
// the next one.
async function dropMeasured($: EngineInterface): Promise<void> {
  await updateSession($, facts => ({ ...facts, liveSession: null, liveWeek: null }))
}

// The numbers in the state belong to the login of the profile answer that the memory holds. An answer that differs
// from it in its key or its email names a second login, and the numbers leave in the same write, after the windows
// that the client measured. Two profiles with no key can differ in the email alone. With no answer fetched before,
// the numbers were fetched and the windows measured with this session's own credential, and both stay. The memory
// comes before the state's write, so a write that does not land leaves a memory that describes no state.
async function askProfile(
  $: EngineInterface, facts: UsageFacts, held: LoginMemory, handle: string, lifeMs: number,
): Promise<UsageFacts> {
  const now = await $.clock.now()
  const { profile } = facts
  if (!isDue(profile.nextAt, now, ONE_HOUR)) {
    return facts
  }
  const answer = await send($, 'profile', handle)
  const answeredAt = await $.clock.now()
  const parsed = answer?.status === 200 ? parseProfile(parseJson(answer.text)) : null
  if (parsed === null) {
    const failed: UsageFacts = { ...facts, profile: { ...profile, ...booked(profile.backoffMs, answer, answeredAt) } }
    await writeUsage($, failed)

    return failed
  }
  const isSecondLogin = profile.fetchedAt !== null && (held.key !== parsed.key || held.email !== parsed.email)
  const generation = facts.generation + 1
  const next: UsageFacts = {
    ...facts,
    generation,
    profile: { backoffMs: null, fetchedAt: now, nextAt: now + lifeMs, plan: parsed.plan, tier: parsed.tier },
    usage: isSecondLogin ? null : facts.usage,
  }
  if (isSecondLogin) {
    await dropMeasured($)
  }
  memory = { ...held, email: parsed.email, generation, key: parsed.key }
  await writeUsage($, next)

  return next
}

// The band shows the last good numbers through an outage, and the time of their fetch lets them turn stale on their
// real age.
function settled(
  record: UsageRecord | null, answer: HttpResponse | null, sentAt: number, answeredAt: number, intervalMs: number,
): UsageRecord {
  const body = answer?.status === 200 ? parseUsage(parseJson(answer.text)) : null
  if (body !== null) {
    return { backoffMs: null, body, fetchedAt: sentAt, nextAt: sentAt + intervalMs }
  }
  return {
    body: record?.body ?? null,
    fetchedAt: record?.fetchedAt ?? null,
    ...booked(record?.backoffMs ?? null, answer, answeredAt),
  }
}

// The sessions of one account in one organization share the record in the store. Before its request a session writes a
// claim there, a next try one minute ahead, and a second session that reads the claim sends no request of its own. The
// store has no write that tests the value first, so two sessions that find the record due at the same moment can both
// ask. A session with no key cannot tell whose numbers it holds, so it keeps them in its own state. So does a round
// that could not read the config file: it would not see a login change, and a second account's numbers would land under
// the first account's key.
async function askUsage(
  $: EngineInterface, facts: UsageFacts, handle: string, intervalMs: number, isLoginRead: boolean,
): Promise<void> {
  const now = await $.clock.now()
  const key = isLoginRead ? memory?.key ?? null : null
  const address = key === null ? null : storeKey(key)
  const shared = address === null ? null : readRecord(await $.store.get(address))
  // The store has no usable record for numbers that this session fetched before it had a key. Without them the first
  // round with a key would ask before its time, and a failed answer would write a record with no body.
  const record = shared ?? facts.usage
  if (!isDue(record?.nextAt ?? null, now, Math.max(intervalMs, ONE_HOUR))) {
    if (address !== null) {
      await writeUsage($, { ...facts, usage: record })
    }
    return
  }
  const claim: UsageRecord = {
    backoffMs: record?.backoffMs ?? null,
    body: record?.body ?? null,
    fetchedAt: record?.fetchedAt ?? null,
    nextAt: now + CLAIM_MS,
  }
  await (address === null ? writeUsage($, { ...facts, usage: claim }) : $.store.set(address, claim))
  const answer = await send($, 'usage', handle)
  const answeredAt = await $.clock.now()
  // A stored fetch time after this request's start marks numbers that a second session fetched while the answer was
  // on its way, and those are the newer ones. The claim of this session can show such a time too: it keeps the time
  // of the fetch before it, which lies after `now` where the machine's clock has moved backwards. A time equal to
  // the claim's is thus no second session's fetch.
  const latest = address === null ? null : readRecord(await $.store.get(address))
  const isNewer = latest !== null && latest.fetchedAt !== null && latest.fetchedAt > now &&
    latest.fetchedAt !== claim.fetchedAt
  const final = isNewer ? latest : settled(record, answer, now, answeredAt, intervalMs)
  if (address !== null && !isNewer) {
    await $.store.set(address, final)
  }
  await writeUsage($, { ...facts, usage: final })
}

// The memory comes before the state's write, so a write that does not land leaves a memory that describes no state,
// and the next round starts over again.
async function startOver(
  $: EngineInterface, held: LoginMemory, next: UsageFacts, isLoginChange: boolean,
): Promise<void> {
  memory = held
  if (isLoginChange) {
    await dropMeasured($)
  }
  await writeUsage($, next)
}

async function runRound($: EngineInterface, options: Options, env: EnvFacts): Promise<void> {
  const facts = await readUsage($)
  // The usage state outlives a reload too, so a round that may not ask empties what an earlier start left there. A
  // record in the store may still be what a second session's schedule lives on, so it stays. A round that asks
  // nothing has no login to remember either.
  if (!options.hasUsageLine || options.usageIntervalSeconds === 0 || env.isCustomEndpoint) {
    memory = null
    if (!isEmpty(facts)) {
      await writeUsage($, EMPTY_USAGE)
    }
    return
  }
  // A round that cannot ask has no use for the handle or for the ids of the config file, so each one is asked for
  // only once the checks before it have passed. The handle stays in this round, so it reaches no state, no store and
  // no log.
  const authorization = await $.session.authorize().catch(() => null)
  const credential: Credential = authorization?.kind ?? 'none'
  if (authorization === null || authorization.kind !== 'bearer') {
    // The email, the measured windows, the numbers and the plan of an earlier subscription login must not outlast it.
    memory = null
    if (credential !== facts.credential) {
      if (facts.credential === 'bearer') {
        await dropMeasured($)
      }
      await writeUsage($, { ...EMPTY_USAGE, credential })
    }
    return
  }
  const login = await readLoginId($, env.configPath)
  const intervalMs = options.usageIntervalSeconds * 1000
  const described = memoryOf(facts)
  let current = facts
  let held: LoginMemory
  // An earlier login's plan and numbers must not stay beside the next login, so the round starts over where it cannot
  // tell that the login is the one that the memory names: no memory of the state, a different kind of credential, a
  // different id in the config file, or a file that was read before and cannot be read now.
  if (described === null || credential !== facts.credential || login.id !== described.read.id ||
    (described.read.isRead && !login.isRead)) {
    held = { email: null, generation: facts.generation + 1, key: null, read: login }
    current = { ...EMPTY_USAGE, credential, generation: held.generation }
    // Only a change that the memory saw on a subscription login takes the windows that the client measured. A memory
    // that describes no state stands for a reload, whose start emptied the windows, or for a write that did not land,
    // whose round already dropped them where they belonged to an earlier login.
    await startOver($, held, current, facts.credential === 'bearer' && described !== null)
  } else {
    held = { ...described, read: login }
    memory = held
  }
  // A round that could not read the config file sees no login change there. Until the profile is asked again, an
  // earlier login's email and plan would stand beside the new login's numbers, so the profile lives for one interval
  // there. One hour caps that life: a round that sees no login change must not trust a profile longer than one that
  // does.
  const lifeMs = login.isRead ? ONE_HOUR : Math.min(intervalMs, ONE_HOUR)
  current = await askProfile($, current, held, authorization.handle, lifeMs)
  await askUsage($, current, authorization.handle, intervalMs, login.isRead)
}

// The state's copy of the environment outlives a reload of the mod, and it is an earlier start's where this start's
// write failed. A round that read the endpoint there could send the credential from behind a gateway, so the caller
// passes the facts that its own start read.
export async function usageRound($: EngineInterface, options: Options, env: EnvFacts): Promise<void> {
  if (isRunning) {
    return
  }
  isRunning = true
  try {
    await runRound($, options, env)
  } finally {
    isRunning = false
  }
}
