import { expect, test } from 'claude-code/testing'

import type { LiveWindow, UsageBody, UsageRecord } from '../types/index.d.ts'
import {
  EMPTY_USAGE, isDue, keepOwnBody, mergeUsage, nextBackoffMs, parseProfile, parseUsage, readRecord, retryAfterMs,
  staleAfterMs,
} from './usage.ts'
import type { UsageView } from './usage.ts'

// 2026-11-18T10:03:20.000Z, a Wednesday.
const NOW = 1794996200000
// One minute and two minutes after NOW.
const SOON = 1794996260000
const LATER = 1794996320000

const NO_LIVE = { session: null, week: null }

function body(known: Partial<UsageBody>): UsageBody {
  return { fable: null, isSpendOff: false, session: null, spend: null, week: null, ...known }
}

function record(known: Partial<UsageBody>, fetchedAt: number): UsageRecord {
  return { backoffMs: null, body: body(known), failure: null, fetchedAt, nextAt: null }
}

function merged(liveSession: LiveWindow | null, known: Partial<UsageBody>, fetchedAt: number, now: number): UsageView {
  const facts = { ...EMPTY_USAGE, usage: record(known, fetchedAt) }

  return mergeUsage({ session: liveSession, week: null }, facts, null, now, 120000)
}

function isStale(age: number, staleAfter: number): boolean | undefined {
  const fetched = record({ session: { percent: 5, resetsAt: null } }, NOW - age)

  return mergeUsage(NO_LIVE, { ...EMPTY_USAGE, usage: fetched }, null, NOW, staleAfter).session?.isStale
}

test('a window ends at its reset time, and a lapsed engine window yields to the fetched one', () => {
  expect(merged(null, { session: { percent: 5, resetsAt: NOW - 1 } }, NOW, NOW).session).toBeNull()
  expect(merged(null, { session: { percent: 5, resetsAt: NOW } }, NOW, NOW).session).toBeNull()
  expect(merged(null, { session: { percent: 5, resetsAt: NOW + 1 } }, NOW, NOW).session?.percent).toBe(5)
  const lapsed = { percent: 90, resetsAt: NOW - 1 }
  expect(merged(lapsed, { session: { percent: 5, resetsAt: SOON } }, NOW, NOW).session?.percent).toBe(5)
})

test('the engine\'s window wins', () => {
  const live = { percent: 23, resetsAt: SOON }
  // The record is older than two intervals, so its own meters read stale.
  const view = merged(live, { session: { percent: 80, resetsAt: LATER } }, NOW - 300000, NOW)

  expect(view.session).toEqual({ isStale: false, percent: 23, resetsAt: SOON })
})

test('the record reads stale after two missed intervals', () => {
  expect(isStale(180000, staleAfterMs(90))).toBe(false)
  expect(isStale(180001, staleAfterMs(90))).toBe(true)
  // At an interval of 60 seconds or less, the floor of 120 seconds decides.
  expect(isStale(120000, staleAfterMs(60))).toBe(false)
  expect(isStale(120001, staleAfterMs(60))).toBe(true)
  expect(isStale(61000, staleAfterMs(30))).toBe(false)
})

test('a fetch time in the future reads as stale', () => {
  expect(isStale(-1, staleAfterMs(60))).toBe(true)
})

test('the spend figure lasts through the month of its fetch and no longer', () => {
  const spend = { limitCents: 5000, percent: null, usedCents: 1200 }
  const fetchedAt = Date.parse('2026-11-15T12:00:00Z')

  expect(merged(null, { spend }, fetchedAt, Date.parse('2026-11-28T12:00:00Z')).spend?.usedCents).toBe(1200)
  expect(merged(null, { spend }, fetchedAt, Date.parse('2026-12-02T12:00:00Z')).spend).toBeNull()
})

test('the spend\'s share comes from the amounts', () => {
  expect(merged(null, { spend: { limitCents: 5000, percent: 99, usedCents: 1200 } }, NOW, NOW).spend?.percent)
    .toBe(24)
  expect(merged(null, { spend: { limitCents: null, percent: 30, usedCents: 1200 } }, NOW, NOW).spend?.percent)
    .toBe(30)
  const off = { isSpendOff: true, spend: { limitCents: 5000, percent: 24, usedCents: 1200 } }
  expect(merged(null, off, NOW, NOW).spend).toBeNull()
})

test('the backoff doubles from two minutes and stops at ten', () => {
  expect(nextBackoffMs(null)).toBe(120000)
  expect(nextBackoffMs(120000)).toBe(240000)
  expect(nextBackoffMs(480000)).toBe(600000)
  expect(nextBackoffMs(600000)).toBe(600000)
})

test('Retry-After is held between one minute and one hour', () => {
  expect(retryAfterMs('5', NOW)).toBe(60000)
  expect(retryAfterMs('300', NOW)).toBe(300000)
  expect(retryAfterMs('7200', NOW)).toBe(3600000)
  expect(retryAfterMs('Wed, 18 Nov 2026 10:04:50 GMT', NOW)).toBe(90000)
  expect(retryAfterMs('Wed, 18 Nov 2026 10:03:19 GMT', NOW)).toBeNull()
  expect(retryAfterMs('soon', NOW)).toBeNull()
})

test('a route is due at its time, and a time too far ahead is no hold', () => {
  expect(isDue(NOW + 1, NOW, 600000)).toBe(false)
  expect(isDue(NOW, NOW, 600000)).toBe(true)
  expect(isDue(NOW + 600000, NOW, 600000)).toBe(false)
  expect(isDue(NOW + 600001, NOW, 600000)).toBe(true)
  expect(isDue(null, NOW, 600000)).toBe(true)
})

test('a body with no content is no answer', () => {
  expect(parseUsage({})).toBeNull()
  expect(parseUsage({ error: { type: 'x' } })).toBeNull()
  expect(parseUsage({ five_hour: {} })).toBeNull()
  expect(parseUsage({ five_hour: { utilization: 23, resets_at: '2026-11-18T12:00:00Z' } }))
    .toEqual(body({ session: { percent: 23, resetsAt: 1795003200000 } }))
  expect(parseUsage({ extra_usage: { is_enabled: false } })?.isSpendOff).toBe(true)
})

test('the Fable window is the scoped weekly limit of that model', () => {
  const limits = [
    { kind: 'weekly_scoped', percent: 70, scope: { model: { display_name: 'Claude Opus' } } },
    { kind: 'weekly_scoped', percent: 40, scope: { model: { display_name: 'Claude Fable' } } },
  ]

  expect(parseUsage({ limits })?.fable).toEqual({ percent: 40, resetsAt: null })
})

test('the identity\'s key is the account id, then the email, and needs the organization', () => {
  const account = { email: 'A@Example.com', uuid: 'u-1' }
  const organization = { uuid: 'o-1' }

  expect(parseProfile({ account, organization })?.key).toBe('u-1/o-1')
  expect(parseProfile({ account: { email: 'A@Example.com' }, organization })?.key).toBe('a@example.com/o-1')
  expect(parseProfile({ account })).toMatchObject({ email: 'A@Example.com', key: null })
  expect(parseProfile({ account: { uuid: 'u-1' } })).toBeNull()
})

test('a stored value of a foreign shape reads as no record', () => {
  const claim = { backoffMs: null, body: null, failure: null, fetchedAt: null, nextAt: SOON }

  expect(readRecord('x')).toBeNull()
  expect(readRecord(null)).toBeNull()
  expect(readRecord({ ...claim, body: 5 })).toBeNull()
  expect(readRecord({ ...claim, body: {} })).toBeNull()
  expect(readRecord({ ...claim, nextAt: 'soon' })).toBeNull()
  expect(readRecord({ backoffMs: null, body: null, fetchedAt: null, nextAt: SOON })).toBeNull()
  expect(readRecord(claim)).toEqual(claim)
})

test('a stored record gives the fields that this version knows alone', () => {
  const known = {
    backoffMs: null,
    body: {
      fable: { percent: 40, resetsAt: null },
      isSpendOff: false,
      session: { percent: 23, resetsAt: null },
      spend: { limitCents: 5000, percent: 24, usedCents: 1200 },
      week: { percent: 61, resetsAt: SOON },
    },
    failure: null,
    fetchedAt: NOW,
    nextAt: SOON,
  }
  const stored = {
    fable: { email: 'a@example.com', percent: 40, resetsAt: null },
    isSpendOff: false,
    session: { email: 'a@example.com', percent: 23, resetsAt: null },
    spend: { email: 'a@example.com', limitCents: 5000, percent: 24, usedCents: 1200 },
    week: { email: 'a@example.com', percent: 61, resetsAt: SOON },
  }

  expect(readRecord({ ...known, body: stored, owner: 'a@example.com' })).toEqual(known)
})

test('a shared record with no body takes the session\'s own body and fetch time alone', () => {
  const window = { session: { percent: 23, resetsAt: null } }
  const own: UsageRecord = { backoffMs: 120000, body: body(window), failure: 500, fetchedAt: NOW, nextAt: SOON }
  const failed: UsageRecord = { backoffMs: 240000, body: null, failure: 403, fetchedAt: null, nextAt: LATER }
  const fetched = record({ session: { percent: 40, resetsAt: null } }, SOON)

  expect(keepOwnBody(failed, own)).toEqual({
    backoffMs: 240000, body: body(window), failure: 403, fetchedAt: NOW, nextAt: LATER,
  })
  expect(keepOwnBody(fetched, own)).toEqual(fetched)
})
