import type { SessionUsage } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import type { Layout, LineLayout } from '../types/index.d.ts'
import { DEFAULT_LAYOUT, LAYOUT_KEY } from './layout.ts'
import type { HostOptions } from './testing.ts'
import {
  bandChips, bandRows, contextBreakdown, drawBand, fakeHost, gitReads, gitRuns, mountBand, runStep, spanColor,
  startSession, stepUsage,
} from './testing.ts'

const TRANSCRIPT = '/projects/app/session.jsonl'

// A clean checkout of `feat/x` with its origin on GitHub.
const CHECKOUT: HostOptions = {
  cwd: '/w/app',
  dirs: ['/w/app'],
  git: { dirs: '.git\n.git\n', stash: '0\n', status: '# branch.head feat/x\n', sync: '0\t0\n' },
  remote: 'git@github.com:acme/app.git',
}

// The links of the band on one surface, and the texts of each Text in it.
async function branchLinks($: Engine, surface: 'desktop' | 'terminal'): Promise<{ hrefs: unknown[]; texts: string[] }> {
  const ui = await mountBand($, surface)
  const links = await ui.findAll({ type: 'Link' })
  const texts = (await ui.findAll({ type: 'Text' })).map(element => element.text)
  await ui.unmount()

  return { hrefs: [...new Set(links.map(link => link.props['href']))], texts }
}

// The clock starts 200 seconds after this row.
const LAST_ROW = '{"type":"assistant","timestamp":"2026-11-18T10:00:00.000Z","isSidechain":false,' +
  '"message":{"role":"assistant","usage":{"input_tokens":2,"cache_read_input_tokens":900,' +
  '"cache_creation_input_tokens":0}}}\n'

const CACHED = stepUsage({ cache_creation_input_tokens: 10, cache_read_input_tokens: 80, input_tokens: 10 })

const TOKENS = {
  context: { percent: 41, tokens: 412000, window: 1000000 },
  rateLimits: [],
  startedAt: 1794996000000,
}

function compactingAt(window: number): SessionUsage {
  return { ...TOKENS, context: { ...TOKENS.context, breakdown: contextBreakdown(window) } }
}

function bandLayout(lines: readonly Partial<LineLayout>[], glyphs = DEFAULT_LAYOUT.band.glyphs): Layout {
  const [first, second, third] = DEFAULT_LAYOUT.band.lines

  return {
    ...DEFAULT_LAYOUT,
    band: { glyphs, lines: [{ ...first, ...lines[0] }, { ...second, ...lines[1] }, { ...third, ...lines[2] }] },
  }
}

// The list replaces the hidden list of the first default line, so it names `session_time`, which that line hides.
const HIDDEN_MODEL = bandLayout([{ hidden: ['session_time', 'model'] }])
const MODEL_FIRST = bandLayout([{ chips: ['model', 'context_tokens', 'cache', 'cache_age', 'effort'] }])

test('the band draws the facts of a step', async ($, on) => {
  const host = fakeHost(on, { model: 'claude-sonnet-5-5' })
  await startSession($, host)
  await runStep($, host, { usage: CACHED })
  await $.session.measure({ changed: ['context'], context: TOKENS.context, rateLimits: [] })

  const chips = await bandChips($)
  expect(chips).toContain('⌸ 412K/1M (41%)')
  expect(chips).toContain('cache:80%')
  expect(chips).toContain('Fable 5.2')
})

test('a step shows the context of its request before the turn ends', async ($, on) => {
  const host = fakeHost(on, { usage: null })
  let usage: SessionUsage = { context: { window: 1000000 }, rateLimits: [], startedAt: TOKENS.startedAt }
  on('session.usage', () => ({ value: usage }))
  await startSession($, host)
  usage = TOKENS
  await runStep($, host, { usage: CACHED })

  expect(await bandChips($)).toContain('⌸ 412K/1M (41%)')
})

test('the share counts against the compaction window', async ($, on) => {
  const host = fakeHost(on, { usage: compactingAt(400000) })
  await startSession($, host)

  expect(await bandChips($)).toContain('⌸ 412K/1M (103%)')
  expect(await spanColor($, '103%')).toBe('#f7768e')
})

test('a compaction window that the client moves reaches the share with the next step', async ($, on) => {
  const host = fakeHost(on, { usage: null })
  let usage = compactingAt(1000000)
  on('session.usage', () => ({ value: usage }))
  await startSession($, host)
  usage = compactingAt(400000)
  await runStep($, host, { usage: CACHED })

  expect(await bandChips($)).toContain('⌸ 412K/1M (103%)')
})

test('a measurement keeps the compaction window', async ($, on) => {
  const host = fakeHost(on, { usage: compactingAt(400000) })
  await startSession($, host)
  await $.session.measure({
    changed: ['context'],
    context: { percent: 50, tokens: 500000, window: 1000000 },
    rateLimits: [],
  })

  expect(await bandChips($)).toContain('⌸ 500K/1M (125%)')
})

test('a measurement with the window of another model shows the client\'s share', async ($, on) => {
  const host = fakeHost(on, { usage: compactingAt(400000) })
  await startSession($, host)
  await $.session.measure({
    changed: ['context'],
    context: { percent: 85, tokens: 170000, window: 200000 },
    rateLimits: [],
  })

  expect(await bandChips($)).toContain('⌸ 170K/200K (85%)')
})

test('the mod asks for the local estimate of the breakdown alone', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  await runStep($, host, { usage: CACHED })

  expect(host.usageAsks).toEqual(['summary', 'summary'])
})

test('an agent\'s step leaves the session line alone', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  await runStep($, host, { usage: CACHED })
  await runStep($, host, { agentId: 'agent-1', usage: stepUsage({ cache_read_input_tokens: 1, input_tokens: 99 }) })

  expect(await bandChips($)).toContain('cache:80%')
})

test('a step that wrote no cache keeps the lifetime', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  await runStep($, host, {
    usage: stepUsage({
      cache_creation_input_tokens: 500,
      cache_read_input_tokens: 80,
      ephemeral_1h_input_tokens: 500,
      ephemeral_5m_input_tokens: 0,
      input_tokens: 10,
    }),
  })
  await runStep($, host, {
    usage: stepUsage({ cache_read_input_tokens: 80, ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 0 }),
  })
  await host.clock.advance(360000)

  expect(await spanColor($, '6m00s')).toBe('#565f89')
})

test('the cache age counts from the start of the request', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  const step = runStep($, host, { durationMs: 90000, usage: CACHED })
  await host.clock.settle()
  await host.clock.advance(90000)
  await step

  expect(await bandChips($)).toContain('cache_age:1m30s')
})

test('the cache age shows at once after a step', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  await host.clock.advance(3000)
  await runStep($, host, { usage: CACHED })

  expect(await bandChips($)).toContain('cache_age:0s')
})

test('a tick moves the cache age of a band on screen', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  await runStep($, host, { usage: CACHED })
  const terminal = await mountBand($, 'terminal')
  const desktop = await mountBand($, 'desktop')
  await host.clock.advance(10000)

  expect((await terminal.find({ text: 'cache_age:', type: 'Text' }))?.text).toContain('cache_age:10s')
  expect((await desktop.find({ text: 'cache_age:', type: 'Text' }))?.text).toContain('cache_age:10s')
  await terminal.unmount()
  await desktop.unmount()
})

// `TOKENS` starts the session 200 seconds before the clock.
test('the session time counts from the start of the session', async ($, on) => {
  const host = fakeHost(on, { usage: TOKENS })
  host.store.set(LAYOUT_KEY, bandLayout([{ hidden: [] }]))
  await startSession($, host)

  expect(await bandChips($)).toContain('session:3m20s')
})

test('/clear drops the facts of the earlier conversation, and a compaction keeps them', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  await runStep($, host, { effort: 'high', usage: CACHED })

  await $.classic.SessionStart({ source: 'compact' })
  await host.clock.settle()
  expect(await bandChips($)).toContain('cache:80%')

  await $.classic.SessionStart({ source: 'clear' })
  await host.clock.settle()
  expect(await bandChips($)).toEqual(['⌸ -/1M (-%)', 'Fable 5.2'])
})

test('a resume does not wait for its transcript', async ($, on) => {
  // The read answers one second after the clock's start, 200 seconds after this row.
  const row = '{"type":"assistant","timestamp":"2026-11-18T10:00:01.000Z","message":{"role":"assistant",' +
    '"usage":{"input_tokens":2,"cache_read_input_tokens":900,"cache_creation_input_tokens":0}}}\n'
  const host = fakeHost(on, { files: { [TRANSCRIPT]: row }, readDelayMs: 1000 })
  await startSession($, host)
  let isAnswered = false
  const resume = $.classic.SessionStart({ source: 'resume', transcript_path: TRANSCRIPT }).then(() => {
    isAnswered = true
  })
  await host.clock.settle()
  expect(isAnswered).toBe(true)

  await host.clock.advance(1000)
  await resume
  expect(await bandChips($)).toContain('cache_age:3m20s')
})

test('a late seed does not replace a newer step', async ($, on) => {
  const older = '{"type":"assistant","timestamp":"2026-11-18T10:00:00.000Z","message":{"role":"assistant",' +
    '"usage":{"input_tokens":90,"cache_read_input_tokens":10,"cache_creation_input_tokens":0}}}\n'
  const host = fakeHost(on, { files: { [TRANSCRIPT]: older }, readDelayMs: 1000, transcriptPath: TRANSCRIPT })
  await startSession($, host)
  await runStep($, host, { usage: CACHED })
  await host.clock.advance(1000)

  expect(await bandChips($)).toContain('cache:80%')
})

test('the band stands back for a survey', async ($, on) => {
  const host = fakeHost(on)
  // Stands for the engine's own node, which the band yields to.
  on('ui.render', { component: 'AbovePrompt' }, ($$, e) => {
    const { Text } = $$.ui.resolve(e)

    return <Text>engine</Text>
  })
  await startSession($, host)

  expect((await drawBand($, { hasSurvey: true })).map(element => element.text)).toEqual(['engine'])
})

test('one failed read at the start still starts the tick', async ($, on) => {
  const host = fakeHost(on, { transcriptPath: null, usage: null })
  const times: unknown[] = []
  on('state.set', (_, e, next) => {
    if (e.key === 'now') {
      times.push(e.value)
    }
    return next(e)
  })
  await startSession($, host)
  expect(times).toEqual([1794996200000])
  expect(await bandChips($)).toContain('Fable 5.2')

  await host.clock.advance(10000)
  expect(times.at(-1)).toBe(1794996210000)
})

test('a rejected usage read at the start still seeds from the transcript', async ($, on) => {
  const host = fakeHost(on, { files: { [TRANSCRIPT]: LAST_ROW }, transcriptPath: TRANSCRIPT, usage: null })
  await startSession($, host)

  const chips = await bandChips($)
  expect(chips).toContain('Fable 5.2')
  expect(chips).toContain('cache_age:3m20s')
})

test('a seed of the earlier conversation does not land after /clear', async ($, on) => {
  const earlier = '{"type":"assistant","timestamp":"2026-11-18T10:00:00.000Z","message":{"role":"assistant",' +
    '"usage":{"input_tokens":10,"cache_read_input_tokens":80,"cache_creation_input_tokens":10}}}\n'
  const host = fakeHost(on, { files: { [TRANSCRIPT]: earlier }, readDelayMs: 1000, transcriptPath: TRANSCRIPT })
  await startSession($, host)
  await $.classic.SessionStart({ source: 'clear' })
  await host.clock.advance(1000)

  expect(await bandChips($)).toEqual(['⌸ -/1M (-%)', 'Fable 5.2'])
})

test('a seed of the start does not land after a /clear during the start\'s reads', async ($, on) => {
  // The start reads the windows for one second and its transcript after that, so the clear comes before the seed's
  // own read begins.
  const host = fakeHost(on, { files: { [TRANSCRIPT]: LAST_ROW }, transcriptPath: TRANSCRIPT, usageDelayMs: 1000 })
  await startSession($, host)
  await $.classic.SessionStart({ source: 'clear' })
  await host.clock.advance(1000)

  expect(await bandChips($)).toEqual(['⌸ -/1M (-%)', 'Fable 5.2'])
})

test('an agent\'s session event leaves the facts alone', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  await runStep($, host, { usage: CACHED })
  await $.classic.SessionStart({ agent_id: 'a1', source: 'fork' })
  await host.clock.settle()

  expect(await bandChips($)).toContain('cache:80%')
})

test('a band with no chip is the engine\'s node', async ($, on) => {
  const host = fakeHost(on)
  host.store.set(LAYOUT_KEY, bandLayout([{ hidden: ['session_time', 'context_tokens', 'model'] }]))
  // Stands for the engine's own node, which the band yields to.
  on('ui.render', { component: 'AbovePrompt' }, ($$, e) => {
    const { Text } = $$.ui.resolve(e)

    return <Text>engine</Text>
  })
  await startSession($, host)

  // Each element of the drawing counts, because an empty Box of the band holds no Text and still takes a row.
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await mountBand($, surface)
    const drawn = (await ui.findAll({})).map(element => ({ text: element.text, type: element.type }))
    await ui.unmount()
    expect(drawn).toEqual([{ text: 'engine', type: 'Text' }])
  }
})

test('a control character in a branch name never reaches the tree', async ($, on) => {
  const host = fakeHost(on, { cwd: '/w/app', files: { '/w/app/.git/HEAD': 'ref: refs/heads/a\u{1b}[31mb\n' } })
  await startSession($, host)

  expect(await bandChips($)).toContain('⎇ app/a[31mb')
})

test('the branch is a link where the surface draws one', async ($, on) => {
  const host = fakeHost(on, CHECKOUT)
  await startSession($, host)

  expect((await branchLinks($, 'desktop')).hrefs).toEqual(['https://github.com/acme/app'])
  const terminal = await branchLinks($, 'terminal')
  expect(terminal.hrefs).toEqual([])
  expect(terminal.texts).toContain('⎇ app')
})

test('a terminal with hyperlinks draws the branch as a link', async ($, on) => {
  const host = fakeHost(on, { ...CHECKOUT, env: { TERM_PROGRAM: 'iTerm.app' } })
  await startSession($, host)

  expect((await branchLinks($, 'terminal')).hrefs).toEqual(['https://github.com/acme/app'])
})

test('the branch is no link with the option off', { options: { links: false } }, async ($, on) => {
  const host = fakeHost(on, CHECKOUT)
  await startSession($, host)
  const desktop = await branchLinks($, 'desktop')

  expect(desktop.hrefs).toEqual([])
  expect(desktop.texts).toContain('⎇ app')
})

test('a hidden chip is not drawn', async ($, on) => {
  const host = fakeHost(on, { usage: TOKENS })
  host.store.set(LAYOUT_KEY, HIDDEN_MODEL)
  await startSession($, host)

  expect(await bandChips($)).toEqual(['⌸ 412K/1M (41%)'])
})

test('a band with no width drops no chip', async ($, on) => {
  const host = fakeHost(on, { usage: TOKENS })
  await startSession($, host)
  await runStep($, host, { effort: 'high', usage: CACHED })

  // `⌸ 412K/1M (41%) │ cache:80% │ cache_age:0s │ Fable 5.2 │ high` is 61 cells.
  expect(await bandChips($, { bodyColumns: 60 })).toEqual(['⌸ 412K/1M (41%)', 'cache_age:0s', 'Fable 5.2', 'high'])
  expect(await bandChips($, { bodyColumns: undefined }))
    .toEqual(['⌸ 412K/1M (41%)', 'cache:80%', 'cache_age:0s', 'Fable 5.2', 'high'])
})

// The engine's own model read still answers the earlier model while the event's hooks run.
test('a model switch redraws the model chip', async ($, on) => {
  const host = fakeHost(on)
  await startSession($, host)
  await $.classic.PostModelSwitch({
    cache_ttl: '1h',
    context_tokens: 0,
    estimated_cache_write_usd: 0,
    from_model: 'claude-fable-5-2',
    pricing: 'catalog',
    prompt_cache_warm: false,
    requested_model: 'haiku',
    source: 'command',
    to_model: 'claude-haiku-4-5',
  })

  expect(await bandChips($)).toContain('Haiku 4.5')
})

// The branch is no link, so the terminal and the desktop draw the same texts.
test('a band chip draws on the line that the layout gives it', { options: { links: false } }, async ($, on) => {
  const host = fakeHost(on, { ...CHECKOUT, usage: TOKENS })
  const [, place] = DEFAULT_LAYOUT.band.lines
  host.store.set(LAYOUT_KEY, bandLayout([
    { chips: ['context_tokens', 'cache', 'cache_age', 'effort'] },
    { chips: [...place.chips, 'model'] },
  ]))
  await startSession($, host)

  expect(await bandRows($)).toEqual([['⌸ 412K/1M (41%)'], ['⎇ app/feat/x', 'Fable 5.2']])
})

test('a band line starts with the glyph of its layout', async ($, on) => {
  const host = fakeHost(on, { usage: TOKENS })
  host.store.set(LAYOUT_KEY, bandLayout([{ glyph: '»' }]))
  await startSession($, host)

  expect(await bandChips($)).toEqual(['» ⌸ 412K/1M (41%)', 'Fable 5.2'])
})

test('a chip draws the glyph of the layout, and an empty glyph draws no space', async ($, on) => {
  const host = fakeHost(on, { usage: TOKENS })
  host.store.set(LAYOUT_KEY, bandLayout([], { ...DEFAULT_LAYOUT.band.glyphs, context_tokens: '', model: 'M' }))
  await startSession($, host)

  expect(await bandChips($)).toEqual(['412K/1M (41%)', 'M Fable 5.2'])
})

test('a chip that the glyphs of a layout do not name draws its default glyph', async ($, on) => {
  const host = fakeHost(on, { usage: TOKENS })
  host.store.set(LAYOUT_KEY, bandLayout([], {}))
  await startSession($, host)

  expect(await bandChips($)).toEqual(['⌸ 412K/1M (41%)', 'Fable 5.2'])
})

test('a glyph longer than four cells is cut to four', async ($, on) => {
  const host = fakeHost(on, { usage: TOKENS })
  host.store.set(LAYOUT_KEY, bandLayout([], { ...DEFAULT_LAYOUT.band.glyphs, model: 'abcde' }))
  await startSession($, host)

  expect(await bandChips($)).toContain('abcd Fable 5.2')
})

const NO_LINKS = { options: { links: false } }

// The branch is no link, so the terminal and the desktop draw the same texts.
test('a glyph that is a control character draws no glyph and no space', NO_LINKS, async ($, on) => {
  const host = fakeHost(on, { ...CHECKOUT, usage: TOKENS })
  host.store.set(LAYOUT_KEY, bandLayout([], { ...DEFAULT_LAYOUT.band.glyphs, branch: '\u{1b}' }))
  await startSession($, host)

  expect((await bandRows($))[1]).toEqual(['app/feat/x'])
})

test('a session takes a layout that another session stored', async ($, on) => {
  const host = fakeHost(on, { usage: TOKENS })
  await startSession($, host)
  host.store.set(LAYOUT_KEY, HIDDEN_MODEL)
  await host.clock.advance(10000)

  expect(await bandChips($)).toEqual(['⌸ 412K/1M (41%)'])
})

test('a refused read of the layout keeps the lines', async ($, on) => {
  const host = fakeHost(on, { usage: TOKENS })
  host.store.set(LAYOUT_KEY, HIDDEN_MODEL)
  await startSession($, host)
  host.refusedLayoutReads = 1
  await host.clock.advance(10000)

  expect(await bandChips($)).toEqual(['⌸ 412K/1M (41%)'])
})

test('a stored value that is no layout draws the default lines', async ($, on) => {
  const host = fakeHost(on, { usage: TOKENS })
  // A text in place of a list, as a hand edit can leave it, passes each later rule of the read without an error, so
  // the check of the shape alone keeps the stored order off the band. A missing member would throw in those rules.
  const teammate = { ...DEFAULT_LAYOUT.rows.teammate, hidden: 'type' }
  host.store.set(LAYOUT_KEY, { ...MODEL_FIRST, rows: { ...MODEL_FIRST.rows, teammate } })
  await startSession($, host)

  expect(await bandChips($)).toEqual(['⌸ 412K/1M (41%)', 'Fable 5.2'])
})

// A checkout of `feat/x` whose call for the git directories answers as for its folder `hooks`. The tests with it draw
// the branch as no link, so the terminal and the desktop draw the same texts.
const IN_HOOKS: HostOptions = { ...CHECKOUT, git: { ...CHECKOUT.git, dirs: '.git\n.git\nhooks/\n' } }

test('the subfolder shows below the top of the working tree alone', NO_LINKS, async ($, on) => {
  const host = fakeHost(on, IN_HOOKS)
  host.store.set(LAYOUT_KEY, bandLayout([{}, { hidden: [] }]))
  await startSession($, host)
  expect((await bandRows($))[1]).toEqual(['⎇ app/feat/x', '⌂ hooks/'])

  host.git.dirs = '.git\n.git\n\n'
  await host.clock.advance(10000)
  expect((await bandRows($))[1]).toEqual(['⎇ app/feat/x'])
})

test('the subfolder starts hidden', NO_LINKS, async ($, on) => {
  const host = fakeHost(on, IN_HOOKS)
  await startSession($, host)

  expect((await bandRows($))[1]).toEqual(['⎇ app/feat/x'])
})

// The answer of `git log` for a commit 2 hours and 10 minutes before the clock's start.
const LAST_COMMIT = 'a1b2c3d\n1794988400\n'
const SHOWS_COMMIT = bandLayout([{}, { hidden: ['subfolder', 'git_lines'] }])
const SHOWS_LINES = bandLayout([{}, { hidden: ['subfolder', 'git_commit'] }])

test('the last commit shows its hash and its age', NO_LINKS, async ($, on) => {
  const host = fakeHost(on, { ...CHECKOUT, git: { ...CHECKOUT.git, log: LAST_COMMIT } })
  host.store.set(LAYOUT_KEY, SHOWS_COMMIT)
  await startSession($, host)

  expect((await bandRows($))[1]).toEqual(['⎇ app/feat/x', 'a1b2c3d 2h10m'])
})

test('the changed lines add up over the files, and a binary file counts none', NO_LINKS, async ($, on) => {
  const diff = '3\t1\tsrc/a.ts\n1\t0\tsrc/b.ts\n-\t-\tlogo.png\n'
  const host = fakeHost(on, { ...CHECKOUT, git: { ...CHECKOUT.git, diff } })
  host.store.set(LAYOUT_KEY, SHOWS_LINES)
  await startSession($, host)

  expect((await bandRows($))[1]).toEqual(['⎇ app/feat/x', 'Δ +4 -1'])
})

test('a side with no line draws no part, and no line draws no chip', NO_LINKS, async ($, on) => {
  const host = fakeHost(on, { ...CHECKOUT, git: { ...CHECKOUT.git, diff: '0\t5\tsrc/a.ts\n' } })
  host.store.set(LAYOUT_KEY, SHOWS_LINES)
  await startSession($, host)
  expect((await bandRows($))[1]).toEqual(['⎇ app/feat/x', 'Δ -5'])

  host.git.diff = ''
  await host.clock.advance(10000)
  expect((await bandRows($))[1]).toEqual(['⎇ app/feat/x'])
})

test('a hidden chip starts no git call', async ($, on) => {
  const host = fakeHost(on, CHECKOUT)
  await startSession($, host)
  await host.clock.advance(10000)

  expect(gitReads(host)).toBe(2)
  expect(gitRuns(host, 'log')).toBe(0)
  expect(gitRuns(host, 'diff')).toBe(0)
})

test('a chip that a layout shows later gets its fact', NO_LINKS, async ($, on) => {
  const host = fakeHost(on, { ...CHECKOUT, git: { ...CHECKOUT.git, diff: '3\t1\tsrc/a.ts\n', log: LAST_COMMIT } })
  await startSession($, host)
  host.store.set(LAYOUT_KEY, SHOWS_COMMIT)
  await host.clock.advance(20000)

  expect((await bandRows($))[1]).toEqual(['⎇ app/feat/x', 'a1b2c3d 2h10m'])
  expect(gitRuns(host, 'diff')).toBe(0)
})
