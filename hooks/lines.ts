import type { GitFacts, LineLayout, PlaceFacts, SessionFacts } from '../types/index.d.ts'
import { cellWidth, fitLine } from './fit.ts'
import { displayPath, formatDuration, formatTokens, modelLabel } from './format.ts'
import { shownChips } from './layout.ts'
import type { Chip, Color, Span } from './palette.ts'
import { fillColor, span } from './palette.ts'
import type { Meter, SpendMeter, UsageView } from './usage.ts'

const FIVE_MINUTES = 300000
const ONE_HOUR = 3600000

function ratioSpans(used: string, limit: string, share: string, amountColor: Color, shareColor: Color): Span[] {
  return [
    span(used, amountColor),
    span('/', 'comment'),
    span(limit, amountColor),
    span(' (', 'comment'),
    span(share, shareColor),
    span(')', 'comment'),
  ]
}

export function contextTokensChip(tokens: number, size: number, share: number): Chip {
  return {
    name: 'context_tokens',
    spans: ratioSpans(formatTokens(tokens), formatTokens(size), `${Math.round(share)}%`, 'blue', fillColor(share)),
  }
}

const UNKNOWN = '-'

// The engine has no count before the first request of a conversation, and the chip keeps its place with dashes in
// the comment color so that the line does not shift when the count arrives.
function contextChip(facts: SessionFacts): Chip {
  const { contextPercent: percent, contextTokens: tokens, contextWindow: size } = facts
  const hasSize = size !== null && size > 0
  if (percent === null || tokens === null || !hasSize) {
    const limit = hasSize ? formatTokens(size) : UNKNOWN

    return { name: 'context_tokens', spans: ratioSpans(UNKNOWN, limit, `${UNKNOWN}%`, 'comment', 'comment') }
  }
  // The client compacts ahead of its window, so the share has no cap, and a share past 100 shows how far past the
  // window the conversation is. With no window, before the first read lands or where the client gives no breakdown,
  // the share is the client's own share of the model's window.
  const share = facts.compactWindow === null
    ? Math.min(Math.max(percent, 0), 100)
    : (tokens * 100) / facts.compactWindow

  return contextTokensChip(tokens, size, share)
}

// The share counts the tokens written to the cache as well, so a turn that rebuilt the cache reads low.
function cacheChip(facts: SessionFacts): Chip | null {
  const read = Math.max(facts.cacheRead ?? 0, 0)
  const total = read + Math.max(facts.input ?? 0, 0) + Math.max(facts.cacheCreation ?? 0, 0)
  const share = total > 0 ? Math.floor((read * 100) / total) : 0

  return share > 0 ? { name: 'cache', spans: [span('cache:', 'comment'), span(`${share}%`, 'green')] } : null
}

// The hour is asked first. Where one request wrote at both lifetimes, a part of its prefix stays cached after the
// five-minute part has run out, and the age chip must not call that cache expired.
export function cacheLifetime(oneHourTokens: number | null, fiveMinuteTokens: number | null): number | null {
  if ((oneHourTokens ?? 0) > 0) {
    return ONE_HOUR
  }
  if ((fiveMinuteTokens ?? 0) > 0) {
    return FIVE_MINUTES
  }
  return null
}

// The first mark leaves time for one more request before the cache runs out: one minute of the five, ten of the
// sixty. With no lifetime read yet either one may hold, so the marks are the two ends: amber where a five-minute cache
// has run out, red where a one-hour cache has too.
function ageMarks(lifetime: number | null): readonly [number, number] {
  if (lifetime === FIVE_MINUTES) {
    return [240000, FIVE_MINUTES]
  }
  if (lifetime === ONE_HOUR) {
    return [3000000, ONE_HOUR]
  }
  return [FIVE_MINUTES, ONE_HOUR]
}

function ageChip(facts: SessionFacts, now: number): Chip | null {
  if (facts.lastStepAt === null || now < facts.lastStepAt) {
    return null
  }
  const age = now - facts.lastStepAt
  const [warn, expire] = ageMarks(facts.cacheTtlMs)
  const color: Color = age >= expire ? 'red' : age >= warn ? 'amber' : 'comment'

  return { name: 'cache_age', spans: [span('cache_age:', 'comment'), span(formatDuration(age), color)] }
}

function modelChip(facts: SessionFacts): Chip | null {
  if (facts.model === null) {
    return null
  }
  const label = span(modelLabel(facts.model), 'magenta')

  return label.text === '' ? null : { name: 'model', spans: [label] }
}

const EFFORT_COLORS: ReadonlyMap<string, Color> = new Map([
  ['high', 'magenta'],
  ['low', 'comment'],
  ['max', 'magenta'],
  ['medium', 'comment'],
  ['xhigh', 'magenta'],
])

// A value outside the engine's levels, such as a number, is no level a person chose.
export function effortChip(level: string | null): Chip | null {
  const color = level === null ? undefined : EFFORT_COLORS.get(level)

  return level === null || color === undefined ? null : { name: 'effort', spans: [span(level, color, true)] }
}

function sessionTimeChip(facts: SessionFacts, now: number): Chip | null {
  if (facts.startedAt === null) {
    return null
  }
  return { name: 'session_time', spans: [span(`session:${formatDuration(now - facts.startedAt)}`, 'comment')] }
}

export function sessionChips(facts: SessionFacts, now: number): Chip[] {
  return [
    contextChip(facts), cacheChip(facts), ageChip(facts, now), modelChip(facts), effortChip(facts.effort),
    sessionTimeChip(facts, now),
  ].filter(chip => chip !== null)
}

function cwdChip(cwd: string, home: string | null, color: Color): Chip {
  return { name: 'cwd', spans: [span(displayPath(cwd, home), color)] }
}

export function branchChip(
  repoName: string | null, branch: string, isOnDefaultBranch: boolean, isMissing: boolean, href?: string,
): Chip {
  const color: Color = isMissing ? 'red' : isOnDefaultBranch ? 'green' : 'magenta'
  const spans = repoName === null
    ? [span(branch, color, false, href)]
    : [span(repoName, isMissing ? 'red' : 'cyan', false, href), span(`/${branch}`, color, false, href)]

  return { name: 'branch', spans }
}

function countsChip(name: string, counts: readonly (Span | null)[]): Chip | null {
  const shown = counts.filter(count => count !== null)
  const spans = shown.flatMap((count, at) => (at === 0 ? [count] : [span(' '), count]))

  return spans.length === 0 ? null : { name, spans }
}

function filesChip(git: GitFacts): Chip | null {
  return countsChip('git_files', [
    git.filesAdded > 0 ? span(`+${git.filesAdded}`, 'green') : null,
    git.filesRemoved > 0 ? span(`-${git.filesRemoved}`, 'red') : null,
    git.filesChanged > 0 ? span(`~${git.filesChanged}`, 'amber') : null,
  ])
}

function stashChip(git: GitFacts): Chip | null {
  return git.stash > 0 ? { name: 'git_stash', spans: [span(`stash:${git.stash}`, 'amber')] } : null
}

function syncChip(git: GitFacts): Chip | null {
  const sides = [git.ahead > 0 ? `+${git.ahead}` : null, git.behind > 0 ? `-${git.behind}` : null]
    .filter(side => side !== null)

  return sides.length === 0 ? null : { name: 'git_sync', spans: [span(`sync:${sides.join('/')}`, 'comment')] }
}

function stateChip(git: GitFacts): Chip | null {
  const { state } = git
  const color: Color = state === 'conflict' ? 'red' : 'amber'

  return state === null ? null : { name: 'git_state', spans: [span(state, color, true)] }
}

function worktreeChip(git: GitFacts): Chip | null {
  return git.isLinkedWorktree ? { name: 'git_worktree', spans: [span('gwt', 'amber')] } : null
}

function subfolderChip(git: GitFacts): Chip | null {
  // The state of a session outlives a reload of the mod, so a place that an earlier version wrote lacks the subfolder,
  // and `==` takes an absent subfolder as none. The place read at the start that the reload raises writes it.
  if (git.subfolder == null) {
    return null
  }
  return { name: 'subfolder', spans: [span(git.subfolder, 'cyan')] }
}

function commitChip(git: GitFacts, now: number): Chip | null {
  // The state of a session outlives a reload of the mod, so a place that an earlier version wrote lacks the commit, and
  // `==` takes an absent commit as none. The place read at the start that the reload raises writes it.
  if (git.commit == null) {
    return null
  }
  const age = formatDuration(now - git.commit.time)

  return { name: 'git_commit', spans: [span(`${git.commit.hash} ${age}`, 'comment')] }
}

function linesChip(git: GitFacts): Chip | null {
  return countsChip('git_lines', [
    git.linesAdded > 0 ? span(`+${git.linesAdded}`, 'green') : null,
    git.linesRemoved > 0 ? span(`-${git.linesRemoved}`, 'red') : null,
  ])
}

export function placeChips(place: PlaceFacts | null, home: string | null, hasLinks: boolean, now: number): Chip[] {
  if (place === null) {
    return []
  }
  const { cwd } = place
  if (place.isMissing) {
    const { kept } = place

    return [kept === null ? cwdChip(cwd, home, 'red') : branchChip(kept.repoName, kept.branch, false, true)]
  }
  const { git } = place
  if (git === null) {
    return [cwdChip(cwd, home, 'cyan')]
  }
  // Each chip after the identity comes from a separate read, so a branch that could not be read hides none of them.
  const { branch } = git
  const href = hasLinks && git.webUrl !== null ? git.webUrl : undefined
  const identity = branch === null
    ? cwdChip(cwd, home, 'cyan')
    : branchChip(git.repoName, branch, git.isOnDefaultBranch, false, href)

  return [
    identity, filesChip(git), stashChip(git), syncChip(git), stateChip(git), worktreeChip(git), subfolderChip(git),
    commitChip(git, now), linesChip(git),
  ].filter(chip => chip !== null)
}

const ACCOUNT_LENGTH = 32

// The usage line is there for the windows, and a long email would push them out of a narrow band, so the chip keeps
// the first 32 characters. An email with nothing to draw gets no chip, because a chip of no width still takes a
// separator.
function accountChip(email: string | null): Chip | null {
  const label = span([...(email?.trim() ?? '')].slice(0, ACCOUNT_LENGTH).join(''), 'magenta')

  return cellWidth(label.text) > 0 ? { name: 'usage_account', spans: [label] } : null
}

function planChip(plan: string | null): Chip | null {
  const label = span(plan ?? '', 'magenta')

  return cellWidth(label.text) > 0 ? { name: 'usage_plan', spans: [label] } : null
}

// The fill color tells how full a window is now, and a share older than two intervals can no longer tell that.
function meterColor(isStale: boolean, percent: number): Color {
  return isStale ? 'comment' : fillColor(percent)
}

function share(percent: number): string {
  return `${Math.max(Math.round(percent), 0)}%`
}

function countdown(resetsAt: number | null, now: number): Span[] {
  return resetsAt !== null && resetsAt > now ? [span(` (${formatDuration(resetsAt - now)})`, 'comment')] : []
}

function windowChip(name: string, label: string, meter: Meter | null, now: number): Chip | null {
  if (meter === null) {
    return null
  }
  const spans = [
    span(`${label}:`, 'comment'),
    span(share(meter.percent), meterColor(meter.isStale, meter.percent)),
    ...countdown(meter.resetsAt, now),
  ]

  return { name, spans }
}

function dollars(cents: number): string {
  return `$${Math.max(Math.round(cents / 100), 0)}`
}

function spendChip(spend: SpendMeter | null, now: number): Chip | null {
  if (spend === null) {
    return null
  }
  const { limitCents, percent, usedCents } = spend
  const color = meterColor(spend.isStale, percent)
  const meter = usedCents === null || limitCents === null
    ? [span(share(percent), color)]
    : ratioSpans(dollars(usedCents), dollars(limitCents), share(percent), color, color)

  return { name: 'usage_spend', spans: [span('spend:', 'comment'), ...meter, ...countdown(spend.resetsAt, now)] }
}

// The status 0 stands for a request with no answer, which has no status of its own to show.
function failureChip(failure: UsageView['failure']): Chip | null {
  if (failure === null) {
    return null
  }
  const status = failure.status === 0 ? 'failed' : String(failure.status)

  return { name: 'usage_error', spans: [span(`${failure.route}:${status}`, 'comment')] }
}

export function usageChips(view: UsageView, now: number): Chip[] {
  return [
    accountChip(view.email),
    planChip(view.plan),
    windowChip('usage_session', '5h', view.session, now),
    windowChip('usage_week', '7d', view.week, now),
    windowChip('usage_fable', 'fable', view.fable, now),
    spendChip(view.spend, now),
    failureChip(view.failure),
  ].filter(chip => chip !== null)
}

// The glyph of a place marks the place, so it takes the color and the link of the place.
const PLACE_CHIPS: ReadonlySet<string> = new Set(['branch', 'cwd', 'subfolder'])

// The read of a stored layout cleans each glyph, so a glyph joins the text of a place as it is.
export function withGlyph(chip: Chip, glyph: string): Chip {
  if (glyph === '') {
    return chip
  }
  const spans = PLACE_CHIPS.has(chip.name)
    ? chip.spans.map((part, at) => (at === 0 ? { ...part, text: `${glyph} ${part.text}` } : part))
    : [glyphSpan(glyph), ...chip.spans]

  return { ...chip, spans }
}

// A chip's glyph is a part of the chip, so it goes on before the fit, which counts its cells.
function layoutChips(
  chips: readonly Chip[], line: LineLayout, glyphs: Readonly<Record<string, string>>,
): Chip[] {
  const byName = new Map(chips.map(chip => [chip.name, chip]))

  return shownChips(line).map(name => byName.get(name)).filter(chip => chip !== undefined)
    .map(chip => withGlyph(chip, glyphs[chip.name] ?? ''))
}

function glyphSpan(glyph: string): Span {
  return span(`${glyph} `, 'comment')
}

export function lineGlyph(line: LineLayout): Span | null {
  return line.glyph === '' ? null : glyphSpan(line.glyph)
}

// Put on a chip before the fit, the line's glyph would leave with that chip when it is hidden or dropped.
function withLineGlyph(chips: readonly Chip[], glyph: Span | null): Chip[] {
  const [first, ...rest] = chips

  return glyph === null || first === undefined ? [...chips] : [{ ...first, spans: [glyph, ...first.spans] }, ...rest]
}

export function fitLayoutLine(
  chips: readonly Chip[], line: LineLayout, glyphs: Readonly<Record<string, string>>, maxWidth: number,
  fit: (laid: readonly Chip[], width: number, drop: readonly string[]) => Chip[] = fitLine,
): Chip[] {
  const glyph = lineGlyph(line)
  const width = glyph === null ? maxWidth : maxWidth - cellWidth(glyph.text)

  return fit(layoutChips(chips, line, glyphs), width, line.drop)
}

export function composeLine(
  chips: readonly Chip[], line: LineLayout, glyphs: Readonly<Record<string, string>>, maxWidth: number,
  fit?: (laid: readonly Chip[], width: number, drop: readonly string[]) => Chip[],
): Chip[] {
  return withLineGlyph(fitLayoutLine(chips, line, glyphs, maxWidth, fit), lineGlyph(line))
}
