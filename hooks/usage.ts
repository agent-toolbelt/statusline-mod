import type {
  FetchedSpend, FetchedWindow, Identity, LiveWindow, UsageBody, UsageFacts, UsageRecord,
} from '../types/index.d.ts'
import { derivePlan, planLabel } from './format.ts'

export const EMPTY_USAGE: UsageFacts = {
  credential: 'none',
  loginId: null,
  profile: { backoffMs: null, fetchedAt: null, identity: null, nextAt: null },
  usage: null,
}

const FIRST_BACKOFF = 120000
const LAST_BACKOFF = 600000
const SHORTEST_WAIT = 60000
const LONGEST_WAIT = 3600000

export function storeKey(identityKey: string): string {
  return `usage/${identityKey}`
}

type Json = Readonly<Record<string, unknown>>

function object(value: unknown): Json | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : null
}

function number(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function flag(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}

function time(value: unknown): number | null {
  const at = typeof value === 'string' ? Date.parse(value) : NaN

  return Number.isFinite(at) ? at : null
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
// seat with the spend switched off has given a reading.
export function parseUsage(body: unknown): UsageBody | null {
  const raw = object(body) ?? {}
  const fiveHour = object(raw['five_hour'])
  const sevenDay = object(raw['seven_day'])
  const limits = limitList(raw['limits'])
  const extra = object(raw['extra_usage'])
  const spend: FetchedSpend | null = extra === null ? null : {
    limitCents: number(extra['monthly_limit']),
    percent: number(extra['utilization']),
    usedCents: number(extra['used_credits']),
  }
  const isSpendOff = extra?.['is_enabled'] === false
  const hasMeter = spend !== null && (spend.percent !== null || (spend.usedCents !== null && spend.limitCents !== null))
  const hasContent = fiveHour !== null || sevenDay !== null || (limits !== null && limits.length > 0) || isSpendOff ||
    hasMeter
  if (!hasContent) {
    return null
  }
  const fable = limits?.find(isFableLimit)

  return {
    fable: fable === undefined ? null : windowOf(fable['percent'], fable['resets_at']),
    isSpendOff,
    session: fiveHour === null ? null : windowOf(fiveHour['utilization'], fiveHour['resets_at']),
    spend,
    week: sevenDay === null ? null : windowOf(sevenDay['utilization'], sevenDay['resets_at']),
  }
}

// Each real profile names an email or a plan, so an answer with neither is taken for an error.
export function parseProfile(body: unknown): Identity | null {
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
  const uuid = text(account['uuid'])
  const accountKey = uuid !== null && uuid !== '' ? uuid : email?.toLowerCase() ?? null
  const organizationId = text(organization['uuid'])

  return {
    email,
    // The usage route answers for the organization of the credential, so one account in two organizations needs a key
    // for each.
    key: accountKey === null || organizationId === null || organizationId === ''
      ? accountKey
      : `${accountKey}/${organizationId}`,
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

// The store is shared with the account's other sessions, which may run a later version of the mod, and a person can
// edit its file.
export function readRecord(value: unknown): UsageRecord | null {
  const raw = object(value)
  if (raw === null) {
    return null
  }
  const { backoffMs, body, fetchedAt, nextAt } = raw
  if (!isTime(backoffMs) || !isBody(body) || !isTime(fetchedAt) || !isTime(nextAt)) {
    return null
  }
  return { backoffMs, body, fetchedAt, nextAt }
}

export function nextBackoffMs(earlier: number | null): number {
  return Math.min(Math.max(earlier === null ? FIRST_BACKOFF : earlier * 2, FIRST_BACKOFF), LAST_BACKOFF)
}

// The form RFC 9110 has servers send. A looser parse would read a stray text as a date.
const HTTP_DATE = /^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/

// A date in the past most likely comes from a clock that differs from the server's, so the backoff decides the wait
// instead.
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

// Setting the clock back leaves a stored time far ahead, and the route would wait until the clock caught up.
export function isDue(nextAt: number | null, now: number, maxAheadMs: number): boolean {
  return nextAt === null || nextAt <= now || nextAt - now > maxAheadMs
}

// A short interval would turn the numbers stale at the first slow answer, so two minutes is the least.
export function staleAfterMs(intervalSeconds: number): number {
  return Math.max(intervalSeconds * 2000, 120000)
}

export type Meter = { isStale: boolean; percent: number; resetsAt: number | null }
export type SpendMeter = {
  isStale: boolean; limitCents: number | null; percent: number | null; resetsAt: number | null; usedCents: number | null
}
export type UsageView = {
  email: string | null; fable: Meter | null; plan: string | null; session: Meter | null; spend: SpendMeter | null
  week: Meter | null
}

// An idle session gets no new measure after a reset, so a window that outlived its reset is gone, the engine's too.
function current<T extends { resetsAt: number | null }>(meter: T | null, now: number): T | null {
  return meter === null || meter.resetsAt === null || meter.resetsAt > now ? meter : null
}

function liveMeter(live: LiveWindow | null): Meter | null {
  return live === null ? null : { isStale: false, percent: live.percent, resetsAt: live.resetsAt }
}

function fetchedMeter(fetched: FetchedWindow | null, isStale: boolean): Meter | null {
  return fetched === null ? null : { isStale, percent: fetched.percent, resetsAt: fetched.resetsAt }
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
  if (percent === null && (usedCents === null || limitCents === null)) {
    return null
  }
  return { isStale, limitCents, percent, resetsAt: nextMonth(fetchedAt), usedCents }
}

export function mergeUsage(
  live: { session: LiveWindow | null; week: LiveWindow | null }, record: UsageRecord | null,
  identity: Identity | null, now: number, staleAfter: number,
): UsageView {
  const body = record?.body ?? null
  const fetchedAt = record?.fetchedAt ?? null
  // Numbers stamped at a time the clock has not reached have no age to measure, so they read as stale.
  const isStale = fetchedAt === null || fetchedAt > now || now - fetchedAt > staleAfter
  const spend = body === null || body.isSpendOff || body.spend === null || fetchedAt === null
    ? null
    : spendMeter(body.spend, fetchedAt, isStale)
  const plan = identity === null || identity.plan === null ? '' : planLabel(identity.plan, identity.tier)

  return {
    email: identity?.email ?? null,
    fable: current(fetchedMeter(body?.fable ?? null, isStale), now),
    plan: plan === '' ? null : plan,
    session: current(liveMeter(live.session), now) ?? current(fetchedMeter(body?.session ?? null, isStale), now),
    spend: current(spend, now),
    week: current(liveMeter(live.week), now) ?? current(fetchedMeter(body?.week ?? null, isStale), now),
  }
}
