import type { On, RenderPropsOf, SessionUsage, TurnStepResult, TurnUsage } from 'claude-code'
import { expect, mock } from 'claude-code/testing'
import type { Engine, FoundElement, MockClock, Mounted } from 'claude-code/testing'

import { SEPARATOR } from './palette.ts'

// 2026-11-18T10:03:20.000Z, 200 seconds after a transcript row at 10:00.
const CLOCK_START = 1794996200000

export type HostOptions = {
  // The file system, each path with its text.
  files?: Readonly<Record<string, string>>
  model?: string
  // How long a file read waits for the clock, so a test can land a step while a read is under way.
  readDelayMs?: number
  // null leaves `session.info` without an answer, so the call rejects.
  transcriptPath?: string | null
  // null leaves `session.usage` without an answer, so the call rejects.
  usage?: SessionUsage | null
}

export type StepAnswer = { durationMs: number; usage: TurnUsage | null }

export type FakeHost = {
  clock: MockClock
  // What `session.model` answers, read at each call.
  model: string
  // The answers of the steps to come, oldest first.
  steps: StepAnswer[]
}

const NO_TOKENS: SessionUsage = { context: { window: 1000000 }, rateLimits: [], startedAt: CLOCK_START }

// A path with no file of the test gets no answer, so the call rejects as it does for a missing file.
function fileBytes(files: Readonly<Record<string, string>>, path: string): Uint8Array {
  const text = files[path]
  if (text === undefined) {
    throw new Error(`no file ${path}`)
  }
  return new TextEncoder().encode(text)
}

export function fakeHost(on: On, options: HostOptions = {}): FakeHost {
  const clock = mock.clock(on, { now: CLOCK_START })
  const host: FakeHost = { clock, model: options.model ?? 'claude-fable-5-2', steps: [] }
  const files = options.files ?? {}
  const readDelayMs = options.readDelayMs ?? 0
  const { transcriptPath = '', usage = NO_TOKENS } = options
  mock.env(on, {})
  mock.store(on)

  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => ({ changed: [...e.changed] }))
  on('classic.SessionStart', () => ({}))
  on('classic.PostModelSwitch', () => ({}))
  on('turn.step', async function* (_, e) {
    const answer = host.steps.shift() ?? { durationMs: 0, usage: null }
    if (answer.durationMs > 0) {
      await clock.sleep(answer.durationMs)
    }
    return {
      answer: '',
      index: e.index,
      stopReason: answer.usage === null ? null : 'end_turn',
      toolUses: [],
      turnId: e.turnId,
      usage: answer.usage,
    }
  })
  on('session.model', () => ({ value: host.model }))
  if (usage !== null) {
    on('session.usage', () => ({ value: usage }))
  }
  if (transcriptPath !== null) {
    on('session.info', () => ({ value: { transcriptPath } }))
  }
  on('fs.stat', (_, e) => ({
    value: { isLink: false, kind: 'file', mtimeMs: 0, size: fileBytes(files, e.path).length },
  }))
  on('fs.read', async (_, e) => {
    const bytes = fileBytes(files, e.path)
    if (readDelayMs > 0) {
      await clock.sleep(readDelayMs)
    }
    const start = e.offset ?? 0
    const end = e.length === undefined ? bytes.length : start + e.length

    return { value: new TextDecoder().decode(bytes.subarray(start, end)) }
  })

  return host
}

export async function startSession($: Engine, host: FakeHost): Promise<void> {
  await $.session.start({ cwd: '/', isInteractive: true, surface: 'terminal' })
  await host.clock.settle()
}

export function stepUsage(figures: Partial<TurnUsage>): TurnUsage {
  return {
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
    input_tokens: 0,
    model: 'claude-fable-5-2',
    output_tokens: 0,
    ...figures,
  }
}

export type Step = { agentId?: string; durationMs?: number; effort?: 'high' | 'low'; usage: TurnUsage | null }

export async function runStep($: Engine, host: FakeHost, step: Step): Promise<TurnStepResult> {
  host.steps.push({ durationMs: step.durationMs ?? 0, usage: step.usage })
  const { agentId, effort } = step
  const stream = $.turn.step({
    index: 0,
    messageCount: 1,
    model: 'claude-fable-5-2',
    turnId: 'turn-1',
    ...(agentId === undefined ? {} : { agentId }),
    ...(effort === undefined ? {} : { effort }),
  })
  let read = await stream.next()
  while (read.done !== true) {
    read = await stream.next()
  }
  return read.value
}

const BAND_PROPS: RenderPropsOf['AbovePrompt'] = {
  bodyColumns: 120,
  hasSurvey: false,
  isCollapsed: false,
  isWorking: false,
  maxRows: 16,
  scroll: { bodyRows: 15, offset: 0 },
  view: {},
}

export async function mountBand<P extends 'desktop' | 'terminal'>(
  $: Engine, surface: P, props: Partial<RenderPropsOf['AbovePrompt']> = {},
): Promise<Mounted<P, 'AbovePrompt'>> {
  return $.ui.mount({ component: 'AbovePrompt', plugin: 'statusline-mod', props: { ...BAND_PROPS, ...props }, surface })
}

// The band as the terminal draws it, after a check that the desktop shows the same texts in the same colors and
// weights. The other props differ by surface: the desktop drops `wrap` and adds `bold` beside a weight.
export async function drawBand($: Engine, props: Partial<RenderPropsOf['AbovePrompt']> = {}): Promise<FoundElement[]> {
  const drawings: FoundElement[][] = []
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await mountBand($, surface, props)
    drawings.push(await ui.findAll({ type: 'Text' }))
    await ui.unmount()
  }
  const [terminal = [], desktop = []] = drawings
  const shown = (found: FoundElement[]) => found.map(element => ({
    color: element.props['color'],
    text: element.text,
    weight: element.props['weight'],
  }))
  expect(shown(desktop)).toEqual(shown(terminal))

  return terminal
}

// The chips of each line, read from the line's row, which is the one Text with `maxLines`.
export async function bandChips($: Engine, props: Partial<RenderPropsOf['AbovePrompt']> = {}): Promise<string[]> {
  const drawn = await drawBand($, props)

  return drawn.filter(element => element.props['maxLines'] === 1).flatMap(row => row.text.split(SEPARATOR.text))
}

// A span of the band found by its exact text, so the row that holds it is passed over.
export async function spanColor($: Engine, text: string): Promise<unknown> {
  const drawn = await drawBand($)

  return drawn.find(element => element.text === text && element.props['maxLines'] === undefined)?.props['color']
}
