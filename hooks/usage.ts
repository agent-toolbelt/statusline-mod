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

// The route is undocumented and its fields come and go, so each one is read alone. A list that holds anything but
// objects is of a shape this reading does not know, so none of it is read.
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

// An error envelope with status 200 holds no window, no limit and no spend, and taking it as an answer would wipe
// good numbers. A seat with the spend switched off still answered, so its body counts.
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

// An answer with neither an email nor a plan cannot name the account, so it counts as a failure and the earlier
// identity stays.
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

// Held to the floor, a date in the past would become a wait of one minute that the server never asked for.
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

// The round never books a wait past `maxAheadMs`, so a later time means that the clock jumped, and keeping to it could
// stop the fetch for days.
export function isDue(nextAt: number | null, now: number, maxAheadMs: number): boolean {
  return nextAt === null || nextAt <= now || nextAt - now > maxAheadMs
}

// A single late fetch is normal, so the numbers turn stale only once a second interval has passed, and never within
// two minutes.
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

// The spend renews monthly, and the runtime's time zone stands for the person's.
function nextMonth(at: number): number {
  const day = new Date(at)

  return new Date(day.getFullYear(), day.getMonth() + 1, 1).getTime()
}

// Where both amounts exist the share is computed from them, so the dollars and the share on the chip agree. The reset
// is tied to the fetch time, so an amount that stops updating leaves at the end of its own month.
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

// The engine's windows are live, so they win, and the record fills in the rest.
export function mergeUsage(
  live: { session: LiveWindow | null; week: LiveWindow | null }, record: UsageRecord | null,
  identity: Identity | null, now: number, staleAfter: number,
): UsageView {
  const body = record?.body ?? null
  const fetchedAt = record?.fetchedAt ?? null
  // A time stamp ahead of the clock means the clock was set back after the fetch, so those numbers stay stale until a
  // new fetch replaces them.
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
