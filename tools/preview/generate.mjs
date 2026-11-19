import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { agentBody, agentChips, fitAgentRow, resolveLocation, rowBudget } from '../../hooks/agent.ts'
import { cellWidth } from '../../hooks/fit.ts'
import {
  composeLine, PLACE_DROP, placeChips, SESSION_DROP, sessionChips, USAGE_DROP, USAGE_GLYPH, usageChips,
} from '../../hooks/lines.ts'
import { HEX, joinChips } from '../../hooks/palette.ts'
import { mergeUsage, staleAfterMs } from '../../hooks/usage.ts'

// `nextMonth` in hooks/usage.ts builds its date in the local zone, so without a fixed zone the shell decides the days
// that the spend chip counts down.
process.env.TZ = 'UTC'

const ASSETS = join(import.meta.dirname, '..', '..', 'assets')

const MINUTE = 60000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const NOW = Date.UTC(2026, 0, 21, 9)

// A terminal of 120 columns gives the band 115 cells and a top-level agent row 114. The rule above the band has the
// width of the terminal.
const BAND_COLUMNS = 115
const ROW_COLUMNS = 114
const RULE_COLUMNS = 120
// The rule has the theme's color for the border of the prompt. This gray is that color in the client's dark theme.
const RULE_FILL = '#888888'
const FETCH_INTERVAL_SECONDS = 60

const session = {
  cacheCreation: 2000,
  cacheRead: 97000,
  cacheTtlMs: 5 * MINUTE,
  contextPercent: 41,
  contextTokens: 412000,
  contextWindow: 1000000,
  effort: 'high',
  input: 1000,
  lastStepAt: NOW - 192000,
  liveSession: { percent: 23, resetsAt: NOW + 130 * MINUTE },
  liveWeek: { percent: 61, resetsAt: NOW + 3 * DAY },
  model: 'claude-fable-5-2',
}

const place = {
  cwd: '/home/user/projects/app-feat-x',
  git: {
    ahead: 1,
    behind: 2,
    branch: 'feat/x',
    commonDir: '/home/user/projects/app/.git',
    filesAdded: 2,
    filesChanged: 3,
    filesRemoved: 1,
    isLinkedWorktree: true,
    isOnDefaultBranch: false,
    repoName: 'app',
    stash: 1,
    state: 'rebase',
    webUrl: null,
  },
  isMissing: false,
  link: null,
}

const email = 'user@example.com'

const usage = {
  credential: 'bearer',
  generation: 1,
  profile: {
    backoffMs: null,
    failure: null,
    fetchedAt: NOW - 20 * MINUTE,
    nextAt: NOW + 40 * MINUTE,
    plan: 'max',
    tier: 'default_claude_max_20x',
  },
  usage: {
    backoffMs: null,
    body: {
      fable: { percent: 40, resetsAt: NOW + 3 * DAY },
      isSpendOff: false,
      session: { percent: 23, resetsAt: NOW + 130 * MINUTE },
      spend: { limitCents: 5000, percent: 24, usedCents: 1200 },
      week: { percent: 61, resetsAt: NOW + 3 * DAY },
    },
    failure: null,
    fetchedAt: NOW - 20000,
    nextAt: NOW + 40000,
  },
}

const agent = {
  contextWindowSize: 1000000,
  cwd: '/home/user/projects/app-fix-login',
  description: 'Find the callers of the login check',
  effort: 'medium',
  label: 'List and read files',
  model: 'claude-sonnet-5-5',
  name: null,
  startTime: NOW - 65000,
  tokenCount: 10000,
  type: 'Explore',
}

const agentPlace = {
  branch: 'fix/login',
  commonDir: '/home/user/projects/app/.git',
  isOnDefaultBranch: false,
  repoName: 'app',
}

const FONT = "ui-monospace, 'SF Mono', Menlo, Consolas, 'DejaVu Sans Mono', 'Liberation Mono', monospace"
const FONT_SIZE = 14
// 0.6 of the font size, the usual character width of a monospace font. The fonts above differ a little from it, so
// each line states its width in cells (`textLength`) and the viewer spaces its characters to fit. A path placed by
// cell then meets the gap that its character left.
const CELL = 8.4
const LINE_HEIGHT = 22
const BASELINE = 15.5
const PAD_X = 20
const PAD_Y = 13
const MARGIN = 10
const BACKGROUND = '#1a1b26'
const FOREGROUND = '#c0caf5'

// A viewer whose font has no shape for one of these characters shows a box. The text carries a space in the
// character's place, and a path fills it. Its coordinates count from the start of the cell on the baseline, so a
// point above the baseline has a negative y.
const DRAWN = new Map([
  ['⌁', 'M1.6 -9.4L5.6 -6L2.8 -4.4L6.6 -1.2M4.3 -0.9L6.9 -0.9L6.7 -3.5'],
  ['⌸', 'M1.1 -9.5H7.3V-0.7H1.1ZM2.9 -6.3H5.5M2.9 -3.9H5.5'],
  ['⎇', 'M0.4 -1.3H2.6L5.2 -7.1H8M6.4 -8.7L8 -7.1L6.4 -5.5M5.4 -1.3H8'],
])

function px(value) {
  return String(Number(value.toFixed(2)))
}

function escapeXml(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function toRun(part) {
  return { fill: part.color === null ? FOREGROUND : HEX[part.color], isBold: part.isBold, text: part.text }
}

// The band gives each span to the engine with its hex color, so its lines take the colors from the same table.
function bandRuns(chips) {
  return joinChips(chips).map(toRun)
}

// An agent row reaches the terminal as one string with escape codes, so its picture is read back from that string.
function sgrRuns(body) {
  const runs = []
  let fill = FOREGROUND
  let isBold = false
  let at = 0
  for (const code of body.matchAll(/\u{1b}\[([\d;]*)m/gu)) {
    if (code.index > at) {
      runs.push({ fill, isBold, text: body.slice(at, code.index) })
    }
    const [kind, depth, red, green, blue] = code[1].split(';').map(Number)
    if (kind === 38 && depth === 2) {
      fill = `#${[red, green, blue].map(part => part.toString(16).padStart(2, '0')).join('')}`
    } else if (kind === 1) {
      isBold = true
    } else {
      fill = FOREGROUND
      isBold = false
    }
    at = code.index + code[0].length
  }
  return at < body.length ? [...runs, { fill, isBold, text: body.slice(at) }] : runs
}

function bandLines() {
  const view = mergeUsage(
    { session: session.liveSession, week: session.liveWeek }, usage, email, NOW,
    staleAfterMs(FETCH_INTERVAL_SECONDS),
  )
  const hidden = new Set()
  const rule = { fill: RULE_FILL, isBold: false, isRule: true, text: '─'.repeat(RULE_COLUMNS) }

  return [
    [rule],
    ...[
      composeLine(sessionChips(session, NOW), hidden, BAND_COLUMNS, SESSION_DROP),
      composeLine(placeChips(place, '/home/user', false), hidden, BAND_COLUMNS, PLACE_DROP),
      composeLine(usageChips(view, NOW), hidden, BAND_COLUMNS, USAGE_DROP, USAGE_GLYPH),
    ].map(bandRuns),
  ]
}

function agentLines() {
  const location = resolveLocation(agent, agentPlace, place)
  const chips = fitAgentRow(agentChips(agent, location, NOW), rowBudget(ROW_COLUMNS, 0))

  return [sgrRuns(agentBody(chips, true))]
}

function paletteLines() {
  const entries = Object.entries(HEX).map(([name, hex]) => ({ fill: hex, isBold: false, text: `${name} ${hex}` }))
  const column = Math.max(...entries.map(entry => cellWidth(entry.text))) + 3
  const half = Math.ceil(entries.length / 2)

  return [entries.slice(0, half), entries.slice(half)].map(row => row.map((entry, at) => (
    at === row.length - 1 ? entry : { ...entry, text: entry.text.padEnd(column) }
  )))
}

function lineCells(runs) {
  return runs.reduce((sum, run) => sum + cellWidth(run.text), 0)
}

function drawLine(runs, left, baseline) {
  const strokes = []
  let cells = 0
  const spans = runs.map(run => {
    if (run.isRule === true) {
      // The `─` of some fonts is narrower than a cell, so a row of them would show gaps. One stroke stands for the row.
      const length = cellWidth(run.text)
      const origin = `${px(left + cells * CELL)} ${px(baseline)}`
      strokes.push(`<path transform="translate(${origin})" d="M0 -4.6H${px(length * CELL)}" stroke="${run.fill}"/>`)
      cells += length

      return `<tspan>${' '.repeat(length)}</tspan>`
    }
    let text = ''
    for (const char of run.text) {
      const path = DRAWN.get(char)
      if (path !== undefined) {
        const origin = `${px(left + cells * CELL)} ${px(baseline)}`
        strokes.push(`<path transform="translate(${origin})" d="${path}" stroke="${run.fill}"/>`)
      }
      text += path === undefined ? char : ' '
      cells += cellWidth(char)
    }
    return `<tspan fill="${run.fill}"${run.isBold ? ' font-weight="700"' : ''}>${escapeXml(text)}</tspan>`
  })
  const grid = `x="${px(left)}" y="${px(baseline)}" textLength="${px(cells * CELL)}" lengthAdjust="spacing"`

  return { strokes, text: `<text ${grid} xml:space="preserve">${spans.join('')}</text>` }
}

// White is one of the mod's colors, so a light card would hide an agent's name. Both variants keep the dark card. A
// line sets it off from a dark page, and a shadow from a light one.
function frame(variant, width, height) {
  const box = `x="${MARGIN}" y="${MARGIN}" width="${px(width)}" height="${px(height)}" rx="8" fill="${BACKGROUND}"`
  if (variant === 'dark') {
    return `<rect ${box} stroke="#3b4261"/>`
  }
  const shadow = '<feDropShadow dx="0" dy="2" stdDeviation="4" flood-color="#000000" flood-opacity="0.25"/>'

  return `<defs><filter id="shadow" x="-10%" y="-30%" width="120%" height="180%">${shadow}</filter></defs>` +
    `<rect ${box} filter="url(#shadow)"/>`
}

function picture(title, lines, variant) {
  const width = Math.max(...lines.map(lineCells)) * CELL + 2 * PAD_X
  const height = lines.length * LINE_HEIGHT + 2 * PAD_Y
  const drawn = lines.map((runs, at) => drawLine(runs, MARGIN + PAD_X, MARGIN + PAD_Y + at * LINE_HEIGHT + BASELINE))
  const strokes = drawn.flatMap(line => line.strokes)
  const [fullWidth, fullHeight] = [px(width + 2 * MARGIN), px(height + 2 * MARGIN)]
  const size = `width="${fullWidth}" height="${fullHeight}" viewBox="0 0 ${fullWidth} ${fullHeight}"`

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" ${size} font-family="${FONT}" font-size="${FONT_SIZE}" role="img">`,
    `<title>${escapeXml(title)}</title>`,
    frame(variant, width, height),
    ...drawn.map(line => line.text),
    strokes.length === 0
      ? ''
      : `<g fill="none" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">${strokes.join('')}</g>`,
    '</svg>',
  ].filter(part => part !== '').join('\n') + '\n'
}

const PICTURES = [
  ['agent-row', 'The row of a running agent in the agent list', agentLines()],
  ['band', 'The rule and the three lines of the status line above the prompt', bandLines()],
  ['palette', 'The colors of the status line', paletteLines()],
]

mkdirSync(ASSETS, { recursive: true })
for (const [name, title, lines] of PICTURES) {
  for (const variant of ['dark', 'light']) {
    writeFileSync(join(ASSETS, `${name}-${variant}.svg`), picture(title, lines, variant))
  }
}
