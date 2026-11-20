import type { FetchedSpend, FetchedWindow, LiveWindow, UsageBody, UsageFacts, UsageRecord } from '../types/index.d.ts'
import { derivePlan, planLabel } from './format.ts'
import type { Json } from './json.ts'
import { nonEmptyText, number, object, text, time } from './json.ts'

type Profile = { email: string | null; key: string | null; plan: string | null; tier: string | null }

export const EMPTY_USAGE: UsageFacts = {
  credential: 'none',
  generation: 0,
  profile: { backoffMs: null, failure: null, fetchedAt: null, nextAt: null, plan: null, tier: null },
  usage: null,
}

const FIRST_BACKOFF = 120000
const LAST_BACKOFF = 600000
const SHORTEST_WAIT = 60000
const LONGEST_WAIT = 3600000

export function storeKey(identityKey: string): string {
  return `usage/${identityKey}`
}

function flag(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}

function windowOf(percent: unknown, resetsAt: unknown): FetchedWindow | null {
  const share = number(percent)

  return share === null ? null : { percent: share, resetsAt: time(resetsAt) }
}

// A list with an entry that is no object has changed its form, and a limit picked from it could be the wrong one.
function limitList(value: unknown): Json[] | null {
  if (!Array.isArray(value)) {
    return null
  }
  const entries = value.map(object)

  return entries.every(entry => entry !== null) ? entries : null
}

function isFableLimit(limit: Json): boolean {
  const name = text(object(object(limit['scope'])?.['model'])?.['display_name'])

  return limit['kind'] === 'weekly_scoped' && name !== null && name.includes('Fable')
}

// Status 200 alone proves nothing about the body, so a body must hold a reading before it replaces the last one. A
// seat with the spend switched off has given a reading. A window's object with no share in it has given none, so the
// rule asks the parsed windows.
export function parseUsage(body: unknown): UsageBody | null {
  const raw = object(body) ?? {}
  const fiveHour = object(raw['five_hour'])
  const sevenDay = object(raw['seven_day'])
  const fableLimit = limitList(raw['limits'])?.find(isFableLimit)
  const extra = object(raw['extra_usage'])
  const spend: FetchedSpend | null = extra === null ? null : {
    limitCents: number(extra['monthly_limit']),
    percent: number(extra['utilization']),
    usedCents: number(extra['used_credits']),
  }
  const fable = fableLimit === undefined ? null : windowOf(fableLimit['percent'], fableLimit['resets_at'])
  const isSpendOff = extra?.['is_enabled'] === false
  const session = fiveHour === null ? null : windowOf(fiveHour['utilization'], fiveHour['resets_at'])
  const week = sevenDay === null ? null : windowOf(sevenDay['utilization'], sevenDay['resets_at'])
  const hasMeter = spend !== null && (spend.percent !== null || (spend.usedCents !== null && spend.limitCents !== null))
  const hasReading = fable !== null || session !== null || week !== null || isSpendOff || hasMeter

  return hasReading ? { fable, isSpendOff, session, spend, week } : null
}

// Each real profile names an email or a plan, so an answer with neither is taken for an error.
export function parseProfile(body: unknown): Profile | null {
  const raw = object(body) ?? {}
  const account = object(raw['account']) ?? {}
  const organization = object(raw['organization']) ?? {}
  const address = text(account['email'])?.trim() ?? ''
  const email = address === '' ? null : address
  const plan = derivePlan(
    text(organization['organization_type']), flag(account['has_claude_max']), flag(account['has_claude_pro']),
  )
  if (email === null && plan === null) {
    return null
  }
  const accountKey = nonEmptyText(account['uuid']) ?? email?.toLowerCase() ?? null
  const organizationId = nonEmptyText(organization['uuid'])

  return {
    email,
    // The usage route answers for the organization of the credential, so one account in two organizations needs a key
    // for each. A profile that names no organization gets no key: under the account alone, those two organizations
    // would read and write one record.
    key: accountKey === null || organizationId === null ? null : `${accountKey}/${organizationId}`,
    plan,
    tier: text(organization['rate_limit_tier']),
  }
}

function isTime(value: unknown): value is number | null {
  return value === null || number(value) !== null
}

function isWindow(value: unknown): value is FetchedWindow | null {
  const raw = object(value)

  return value === null || (raw !== null && number(raw['percent']) !== null && isTime(raw['resetsAt']))
}

function isSpend(value: unknown): value is FetchedSpend | null {
  const raw = object(value)

  return value === null ||
    (raw !== null && isTime(raw['limitCents']) && isTime(raw['percent']) && isTime(raw['usedCents']))
}

function isBody(value: unknown): value is UsageBody | null {
  const raw = object(value)

  return value === null || (raw !== null && isWindow(raw['fable']) && typeof raw['isSpendOff'] === 'boolean' &&
    isWindow(raw['session']) && isSpend(raw['spend']) && isWindow(raw['week']))
}

function storedWindow(window: FetchedWindow | null): FetchedWindow | null {
  return window === null ? null : { percent: window.percent, resetsAt: window.resetsAt }
}

function storedSpend(spend: FetchedSpend | null): FetchedSpend | null {
  return spend === null ? null : { limitCents: spend.limitCents, percent: spend.percent, usedCents: spend.usedCents }
}

function storedBody(body: UsageBody | null): UsageBody | null {
  return body === null ? null : {
    fable: storedWindow(body.fable),
    isSpendOff: body.isSpendOff,
    session: storedWindow(body.session),
    spend: storedSpend(body.spend),
    week: storedWindow(body.week),
  }
}

// The store is shared with the account's other sessions, which may run a later version of the mod, and a person can
// edit its file. The checks prove the fields that they ask about and leave the rest in the object. Each installed mod
// reads the state, so the record is built anew from the checked fields.
export function readRecord(value: unknown): UsageRecord | null {
  const raw = object(value)
  if (raw === null) {
    return null
  }
  const { backoffMs, body, failure, fetchedAt, nextAt } = raw
  if (!isTime(backoffMs) || !isBody(body) || !isTime(failure) || !isTime(fetchedAt) || !isTime(nextAt)) {
    return null
  }
  return { backoffMs, body: storedBody(body), failure, fetchedAt, nextAt }
}

// A shared record with no body is a second session's claim, or a failed request of a second session or of this one. Its
// schedule holds for each session of the account, and the figures that this session holds stay beside it, such as those
// that it fetched before it had a key.
export function keepOwnBody(shared: UsageRecord, own: UsageRecord | null): UsageRecord {
  if (shared.body !== null || own === null || own.body === null) {
    return shared
  }
  return withFigures(shared, own)
}

// The fetch time dates the body, so the two come from one record and the figures turn stale on their own age.
export function withFigures(
  schedule: Pick<UsageRecord, 'backoffMs' | 'failure' | 'nextAt'>,
  figures: Pick<UsageRecord, 'body' | 'fetchedAt'> | null,
): UsageRecord {
  return {
    backoffMs: schedule.backoffMs,
    body: figures?.body ?? null,
    failure: schedule.failure,
    fetchedAt: figures?.fetchedAt ?? null,
    nextAt: schedule.nextAt,
  }
}

export function nextBackoffMs(earlier: number | null): number {
  return Math.min(Math.max(earlier === null ? FIRST_BACKOFF : earlier * 2, FIRST_BACKOFF), LAST_BACKOFF)
}

// The form RFC 9110 has servers send. A looser parse would read a stray text as a date.
const HTTP_DATE = /^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/

// A date gives a wait only while it lies after `now`. The server wrote it by its own clock and the answer may have
// been slow, so it can lie at or behind this machine's time. It then gives null, and the backoff sets the wait.
function dateWait(header: string, now: number): number | null {
  const at = HTTP_DATE.test(header) ? Date.parse(header) : NaN

  return Number.isFinite(at) && at > now ? at - now : null
}

// The floor keeps a server's few seconds from making each tick a request.
export function retryAfterMs(header: string | null, now: number): number | null {
  const value = header?.trim() ?? ''
  const wait = /^\d+$/.test(value) ? Number(value) * 1000 : dateWait(value, now)

  return wait === null ? null : Math.min(Math.max(wait, SHORTEST_WAIT), LONGEST_WAIT)
}

// No wait that a round books is longer than `maxAheadMs`. A next try farther ahead than that was booked under a
// clock that has moved backwards since. Held to, it would stop the route until the clock caught up, so it counts as
// due.
export function isDue(nextAt: number | null, now: number, maxAheadMs: number): boolean {
  return nextAt === null || nextAt <= now || nextAt - now > maxAheadMs
}

// A short interval would turn the numbers stale at the first slow answer, so two minutes is the least.
export function staleAfterMs(intervalSeconds: number): number {
  return Math.max(intervalSeconds * 2000, 120000)
}

export type Meter = { isStale: boolean; percent: number; resetsAt: number | null }
export type SpendMeter = {
  isStale: boolean; limitCents: number | null; percent: number; resetsAt: number | null; usedCents: number | null
}
export type UsageView = {
  email: string | null; fable: Meter | null; failure: { route: 'profile' | 'usage'; status: number } | null
  plan: string | null; session: Meter | null; spend: SpendMeter | null; week: Meter | null
}

// An idle session gets no new measure after a reset, so a window that outlived its reset is gone, the engine's too.
function current<T extends { resetsAt: number | null }>(meter: T | null, now: number): T | null {
  return meter === null || meter.resetsAt === null || meter.resetsAt > now ? meter : null
}

function meter(window: FetchedWindow | null, isStale: boolean): Meter | null {
  return window === null ? null : { isStale, percent: window.percent, resetsAt: window.resetsAt }
}

function windowMeter(
  live: LiveWindow | null, fetched: FetchedWindow | null, isStale: boolean, now: number,
): Meter | null {
  return current(meter(live, false), now) ?? current(meter(fetched, isStale), now)
}

function nextMonth(at: number): number {
  const day = new Date(at)

  return new Date(day.getFullYear(), day.getMonth() + 1, 1).getTime()
}

// Showing $12/$50 beside a share of 99% would contradict itself. An amount read in November describes November,
// whenever the band draws it.
function spendMeter(spend: FetchedSpend, fetchedAt: number, isStale: boolean): SpendMeter | null {
  const { limitCents, usedCents } = spend
  const percent = usedCents !== null && limitCents !== null && limitCents > 0
    ? (usedCents * 100) / limitCents
    : spend.percent
  if (percent === null) {
    return null
  }
  return { isStale, limitCents, percent, resetsAt: nextMonth(fetchedAt), usedCents }
}

// A route with a fetched answer keeps showing that answer through an outage, and the fetched figures paint in the
// comment color once they are too old. An outage can fail both routes, and the line draws one status for it, the usage
// route's where it has one.
function failureOf(facts: UsageFacts | null): UsageView['failure'] {
  if (facts === null) {
    return null
  }
  const { profile, usage } = facts
  if (usage !== null && usage.failure !== null && usage.body === null) {
    return { route: 'usage', status: usage.failure }
  }
  if (profile.failure !== null && profile.fetchedAt === null) {
    return { route: 'profile', status: profile.failure }
  }
  return null
}

export function mergeUsage(
  live: { session: LiveWindow | null; week: LiveWindow | null }, facts: UsageFacts | null, email: string | null,
  now: number, staleAfter: number,
): UsageView {
  const record = facts?.usage ?? null
  const body = record?.body ?? null
  const fetchedAt = record?.fetchedAt ?? null
  // A fetch time later than `now` gives a negative age, and a negative age would pass for fresh however old the
  // numbers are. So they read as stale.
  const isStale = fetchedAt === null || fetchedAt > now || now - fetchedAt > staleAfter
  const spend = body === null || body.isSpendOff || body.spend === null || fetchedAt === null
    ? null
    : spendMeter(body.spend, fetchedAt, isStale)
  const profile = facts?.profile ?? null
  const plan = profile === null || profile.plan === null ? '' : planLabel(profile.plan, profile.tier)

  return {
    email,
    fable: current(meter(body?.fable ?? null, isStale), now),
    failure: failureOf(facts),
    plan: plan === '' ? null : plan,
    session: windowMeter(live.session, body?.session ?? null, isStale, now),
    spend: current(spend, now),
    week: windowMeter(live.week, body?.week ?? null, isStale, now),
  }
}
