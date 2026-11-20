import type { EngineInterface, HttpResponse } from 'claude-code'

import type { Credential, EnvFacts, UsageFacts, UsageRecord } from '../types/index.d.ts'
import { isSame, parseJson } from './json.ts'
import type { LoginRead } from './login.ts'
import { forgetLogin, readLoginId } from './login.ts'
import type { Options } from './options.ts'
import { readUsage, updateSession, writeUsage } from './state.ts'
import {
  EMPTY_USAGE, isDue, keepOwnBody, nextBackoffMs, parseProfile, parseUsage, readRecord, retryAfterMs, storeKey,
} from './usage.ts'

const ONE_HOUR = 3600000
const CLAIM_MS = 60000
const ANSWER_LIMIT_MS = 30000

// Two rounds at once would ask the profile route twice and write the state out of order.
let isRunning = false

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

function hasLoginChanged(earlier: LoginRead, read: LoginRead): boolean {
  return read.id !== earlier.id || (earlier.isRead && !read.isRead)
}

// The client fills the two ids of its config file from `account.uuid` and `organization.uuid` of its own profile
// answer (read in the code of client 2.1.328), so for the login on the disk the profile's key and the file's id are the
// same text. The mod learns of a change of the session's login from these ids, and a key that the file's id does not
// confirm names a login whose change the file would not show. The session shares nothing under such a key, as under a
// profile that names none, and asks for its profile again after one interval.
function confirmedKey(held: LoginMemory): string | null {
  return held.key === held.read.id ? held.key : null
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
): { backoffMs: number | null; failure: number; nextAt: number } {
  const wait = retryAfterMs(answer?.headers['retry-after'] ?? null, now)
  if (wait !== null) {
    return { backoffMs, failure: answer?.status ?? 0, nextAt: now + wait }
  }
  const step = nextBackoffMs(backoffMs)

  return { backoffMs: step, failure: answer?.status ?? 0, nextAt: now + step }
}

// The windows that the client measured belong to the login of their measure, and the band prefers them to the
// fetched ones. An idle session gets no new measure, so they leave with their login, ahead of the write that shows
// the next one.
export async function dropMeasured($: EngineInterface): Promise<void> {
  await updateSession($, facts => ({ ...facts, liveSession: null, liveWeek: null }))
}

// A session whose credential changed while the config file still named the earlier login can have written the new
// login's figures under the earlier key, and the round that shows the switch is the first one that can tell. The
// schedule stays, because a wait that the usage route asked for belongs to the next session of that login too.
async function emptyRecord($: EngineInterface, held: LoginMemory): Promise<void> {
  const key = confirmedKey(held)
  if (key === null) {
    return
  }
  const address = storeKey(key)
  try {
    const record = readRecord(await $.store.get(address))
    if (record !== null && record.body !== null) {
      await $.store.set(address, {
        backoffMs: record.backoffMs, body: null, failure: record.failure, fetchedAt: null, nextAt: record.nextAt,
      })
    }
  } catch {
    // The step that follows takes the earlier login's figures off the line and must run whether or not the store took
    // this one.
  }
}

// The numbers in the state belong to the login of the profile answer that the memory holds. An answer that differs
// from it in its key or its email names a second login, and the numbers leave in the same write, after the windows
// that the client measured. Two profiles with no key can differ in the email alone. With no answer fetched before,
// the numbers were fetched and the windows measured with this session's own credential, and both stay. The memory
// comes before the state's write, so a write that does not land leaves a memory that describes no state.
async function askProfile(
  $: EngineInterface, facts: UsageFacts, held: LoginMemory, handle: string, intervalMs: number,
): Promise<{ facts: UsageFacts; held: LoginMemory }> {
  const now = await $.clock.now()
  const { profile } = facts
  if (!isDue(profile.nextAt, now, ONE_HOUR)) {
    return { facts, held }
  }
  const answer = await send($, 'profile', handle)
  const answeredAt = await $.clock.now()
  const parsed = answer?.status === 200 ? parseProfile(parseJson(answer.text)) : null
  if (parsed === null) {
    const failed: UsageFacts = {
      ...facts,
      profile: { ...profile, ...booked(profile.backoffMs, answer, answeredAt) },
    }
    await writeUsage($, failed)

    return { facts: failed, held }
  }
  const isSecondLogin = profile.fetchedAt !== null && (held.key !== parsed.key || held.email !== parsed.email)
  const generation = facts.generation + 1
  const learned: LoginMemory = { ...held, email: parsed.email, generation, key: parsed.key }
  // One hour caps the interval, so an answer whose key the config file does not confirm lives no longer than one that
  // it confirms.
  const lifeMs = confirmedKey(learned) === null ? Math.min(intervalMs, ONE_HOUR) : ONE_HOUR
  const next: UsageFacts = {
    ...facts,
    generation,
    profile: {
      backoffMs: null, failure: null, fetchedAt: now, nextAt: now + lifeMs, plan: parsed.plan, tier: parsed.tier,
    },
    usage: isSecondLogin ? null : facts.usage,
  }
  // The step comes before the memory changes, because a state write that rejects ends the round and the next round has
  // no memory of the earlier key.
  if (parsed.key !== held.key) {
    await emptyRecord($, held)
  }
  if (isSecondLogin) {
    await dropMeasured($)
  }
  memory = learned
  await writeUsage($, next)

  return { facts: next, held: learned }
}

// The band shows the last good numbers through an outage, and the time of their fetch lets them turn stale on their
// real age.
function settled(
  record: UsageRecord | null, answer: HttpResponse | null, sentAt: number, answeredAt: number, intervalMs: number,
): UsageRecord {
  const body = answer?.status === 200 ? parseUsage(parseJson(answer.text)) : null
  if (body !== null) {
    return { backoffMs: null, body, failure: null, fetchedAt: sentAt, nextAt: sentAt + intervalMs }
  }
  const { backoffMs, failure, nextAt } = booked(record?.backoffMs ?? null, answer, answeredAt)

  return {
    backoffMs,
    body: record?.body ?? null,
    failure,
    fetchedAt: record?.fetchedAt ?? null,
    nextAt,
  }
}

// While the request is under way the claim stands in the state, in a second session's or in this one's where it has
// no confirmed key, so it keeps the failure that the band draws.
function claimOf(source: UsageRecord | null, now: number): UsageRecord {
  return {
    backoffMs: source?.backoffMs ?? null,
    body: source?.body ?? null,
    failure: source?.failure ?? null,
    fetchedAt: source?.fetchedAt ?? null,
    nextAt: now + CLAIM_MS,
  }
}

async function askOwnUsage($: EngineInterface, facts: UsageFacts, handle: string, intervalMs: number): Promise<void> {
  const now = await $.clock.now()
  if (!isDue(facts.usage?.nextAt ?? null, now, Math.max(intervalMs, ONE_HOUR))) {
    return
  }
  await writeUsage($, { ...facts, usage: claimOf(facts.usage, now) })
  const answer = await send($, 'usage', handle)
  const answeredAt = await $.clock.now()
  await writeUsage($, { ...facts, usage: settled(facts.usage, answer, now, answeredAt, intervalMs) })
}

// The sessions of one account in one organization share the record in the store. Before its request a session writes a
// claim there, a next try one minute ahead, and a second session that reads the claim sends no request of its own. The
// store has no write that tests the value first, so two sessions that find the record due at the same moment can both
// ask.
async function askSharedUsage(
  $: EngineInterface, facts: UsageFacts, handle: string, intervalMs: number, address: string,
): Promise<void> {
  const now = await $.clock.now()
  const shared = readRecord(await $.store.get(address))
  // The store has no usable record for numbers that this session fetched before it had a key. Without them the first
  // round with a key would ask before its time, and a failed answer would leave the line with no figures. Beside a
  // stored record with no body they stay as well, under that record's schedule.
  const record = shared === null ? facts.usage : keepOwnBody(shared, facts.usage)
  if (!isDue(record?.nextAt ?? null, now, Math.max(intervalMs, ONE_HOUR))) {
    await writeUsage($, { ...facts, usage: record })
    return
  }
  // Figures that this session fetched with no confirmed key can come from a login that the mod could not name, so
  // neither the claim nor a failed request carries a figure of its own record into the store.
  const claim = claimOf(shared, now)
  await $.store.set(address, claim)
  const answer = await send($, 'usage', handle)
  const answeredAt = await $.clock.now()
  const own = settled(record, answer, now, answeredAt, intervalMs)
  // A stored fetch time that differs from the claim's marks numbers that a second session wrote since the claim. Those
  // with a fetch time after this request's start are the newer ones, and where this session's answer failed, each of
  // them wins: a failed request must not write over a good answer. The claim of this session can show a time after
  // `now` too: it keeps the fetch time of the record that it found in the store, which lies after `now` where the
  // machine's clock has moved backwards. A time equal to the claim's is thus no second session's fetch.
  const latest = readRecord(await $.store.get(address))
  const isNewer = latest !== null && latest.fetchedAt !== null && latest.fetchedAt !== claim.fetchedAt &&
    (latest.fetchedAt > now || own.failure !== null)
  const final = isNewer ? latest : own
  if (!isNewer) {
    // A second session can empty the record while this request is under way, so the figures are those of the read
    // after the answer.
    await $.store.set(address, own.failure === null ? own : {
      backoffMs: own.backoffMs,
      body: latest?.body ?? null,
      failure: own.failure,
      fetchedAt: latest?.fetchedAt ?? null,
      nextAt: own.nextAt,
    })
  }
  await writeUsage($, { ...facts, usage: final })
}

// The windows leave first: a drop that fails ends the round with the memory and the state as they were, so the next
// round starts over and drops again. The memory comes before the state's write, so a write that does not land leaves
// a memory that describes no state, and the next round starts over again.
async function startOver(
  $: EngineInterface, held: LoginMemory | null, next: UsageFacts, hasEarlierWindows: boolean,
): Promise<void> {
  if (hasEarlierWindows) {
    await dropMeasured($)
  }
  memory = held
  await writeUsage($, next)
}

async function runRound($: EngineInterface, options: Options, env: EnvFacts): Promise<void> {
  const facts = await readUsage($)
  // The usage state outlives a reload too, so a round that may not ask empties what an earlier start left there. A
  // record in the store may still be what a second session's schedule lives on, so it stays. A round that asks
  // nothing has no login to remember either.
  if (!options.hasUsageLine || options.usageIntervalSeconds === 0 || env.isCustomEndpoint) {
    memory = null
    forgetLogin()
    if (!isSame(facts, EMPTY_USAGE)) {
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
    // A memory says that this copy of the mod ran a subscription round since its start, also where the state took no
    // write of that round. The round thus starts over and drops the windows on a memory as it does on a state that
    // names such a login. The start over empties the memory after its drop, so a drop that fails is tried again in
    // the next round.
    const hasMemory = memory !== null
    forgetLogin()
    if (hasMemory || credential !== facts.credential) {
      await startOver($, null, { ...EMPTY_USAGE, credential }, hasMemory || facts.credential === 'bearer')
    }
    return
  }
  const login = await readLoginId($, env.configPath)
  // An id of an earlier read could store the new login's figures under the earlier login's key, so the round ends
  // here and the next one reads the file again.
  if (login === null) {
    return
  }
  const intervalMs = options.usageIntervalSeconds * 1000
  const described = memoryOf(facts)
  let current = facts
  let held: LoginMemory
  // An earlier login's plan and numbers must not stay beside the next login, so the round starts over where it cannot
  // tell that the login is the one that the memory names: no memory of the state, a different kind of credential, a
  // different id in the config file, or a file that was read before and cannot be read now.
  if (described === null || credential !== facts.credential || hasLoginChanged(described.read, login)) {
    held = { email: null, generation: facts.generation + 1, key: null, read: login }
    current = { ...EMPTY_USAGE, credential, generation: held.generation }
    // The step comes before the memory changes, because a state write that rejects ends the round and the next round
    // has no memory of the earlier key.
    if (described !== null) {
      await emptyRecord($, described)
    }
    // A start over with a memory follows a login change or a state write that did not land, and after both the mod
    // cannot name the login of the windows that the client measured, so they leave. A null memory stands for a
    // reload, whose start emptied the windows, or for a round that could not ask.
    await startOver($, held, current, memory !== null)
  } else {
    held = { ...described, read: login }
    memory = held
  }
  const profiled = await askProfile($, current, held, authorization.handle, intervalMs)
  const key = confirmedKey(profiled.held)
  if (key === null) {
    await askOwnUsage($, profiled.facts, authorization.handle, intervalMs)
  } else {
    await askSharedUsage($, profiled.facts, authorization.handle, intervalMs, storeKey(key))
  }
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
