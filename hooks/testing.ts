import type {
  AgentInfo, CommandRunResult, ContextBreakdownDetail, On, ProcessRunResult, RenderPropsOf, RenderSurface,
  SessionContextBreakdown, SessionUsage, TurnStepResult, TurnUsage, UiOpenResult,
} from 'claude-code'
import { expect, mock } from 'claude-code/testing'
import type { Engine, FoundElement, MockClock, Mounted } from 'claude-code/testing'

import type { Layout, LineLayout } from '../types/index.d.ts'
import { DEFAULT_LAYOUT, LAYOUT_KEY } from './layout.ts'
import { SEPARATOR } from './palette.ts'

// 2026-11-18T10:03:20.000Z, 200 seconds after a transcript row at 10:00.
const CLOCK_START = 1794996200000

// What `session.authorize` hands out, so a request can be checked for it.
const HANDLE = 'handle-of-the-session'

export type GitCall = 'diff' | 'dirs' | 'head' | 'log' | 'stash' | 'status' | 'sync' | 'unmerged'

// A text is the output of a call that exits with 0. A call with no answer rejects, as one does that runs out of
// time or finds no git to run.
export type GitAnswers = Partial<Record<GitCall, ProcessRunResult | string>>

// The answer of one address. `delayMs` holds it on the clock, so a test can act while the request is under way.
export type HttpAnswer = {
  delayMs?: number
  headers?: Readonly<Record<string, string>>
  status: number
  text: string
}

type Kind = 'api-key' | 'bearer'

export type HostOptions = {
  agents?: readonly AgentInfo[]
  // The answers of `http.fetch` by address. An address with no answer rejects, as a refused request does.
  answers?: Readonly<Record<string, HttpAnswer>>
  // The kind of the session's credential. Left out, `session.authorize` answers null, as for a session with no login.
  credential?: Kind
  // The session's directory. Left out, `session.cwd` has no answer, so the band draws no place line.
  cwd?: string
  // The directories that exist, beside each one that holds a path of `files`.
  dirs?: readonly string[]
  // The variables of the environment.
  env?: Readonly<Record<string, string>>
  // The file system, each path with its text.
  files?: Readonly<Record<string, string>>
  git?: GitAnswers
  model?: string
  // How long a file read waits for the clock, so a test can land a step while a read is under way.
  readDelayMs?: number
  // The origin remote of `session.repo`. Left out, the session is in no repository that the engine knows.
  remote?: string
  // null leaves `session.info` without an answer, so the call rejects.
  transcriptPath?: string | null
  // The variables whose read has no answer, so the call rejects.
  unreadableEnv?: readonly string[]
  // null leaves `session.usage` without an answer, so the call rejects.
  usage?: SessionUsage | null
  // How long `session.usage` waits for the clock, so a test can raise an event while the start's reads are under way.
  usageDelayMs?: number
}

export type StepAnswer = { durationMs: number; usage: TurnUsage | null }

export type Run = { argv: readonly string[]; cwd: string | null }

export type Request = {
  hasHandle: boolean
  headers: Readonly<Record<string, string>>
  method: string
  url: string
}

export type FakeHost = {
  // Called after each file read, so a test can change a file between two parts of one read.
  afterRead: (path: string) => void
  // What `agent.list` answers, read at each call.
  agents: AgentInfo[]
  // The answers of `http.fetch` by address, read at each call.
  answers: Record<string, HttpAnswer>
  // The time of each file's last rewrite by a test, which `fs.stat` answers as its change time. A file that no test
  // rewrote has the change time 0.
  changes: Record<string, number>
  clock: MockClock
  // The name of each command that the mod registered, and whether it runs while a turn runs, oldest first.
  commands: { immediate: boolean; name: string }[]
  // What `session.authorize` answers, read at each call.
  credential: Kind | null
  // What `session.cwd` answers, read at each call. null leaves the call without an answer.
  cwd: string | null
  dirs: Set<string>
  // The props of each agent row that reached the engine's own row, oldest first.
  drawnRows: RenderPropsOf['AgentRow'][]
  // The file system, each path with its text, read at each call.
  files: Record<string, string>
  // What each git call answers, read at each call.
  git: GitAnswers
  // How many times the mod asked for the handle of the session's credential.
  handleAsks: number
  // How long the next read of the stored layout waits for the clock. That read answers the value that the store held
  // when it started, so a test can write the store while a read is under way, and it sets the field back to 0.
  heldLayoutReadMs: number
  // How many times the mod read the agent list.
  listReads: number
  // What `session.model` answers, read at each call.
  model: string
  // Each pane that the mod opened, with whether it asked for the keyboard and for Esc as its close, oldest first.
  opens: { closeOnEscape: boolean; focus: boolean; id: string }[]
  // What `ui.open` answers, read at each call.
  placement: UiOpenResult
  // The path of each file read that the mod asked for, oldest first.
  reads: string[]
  // How many of the next reads of the stored layout reject, counted down by each one.
  refusedLayoutReads: number
  // How many of the store's next reads of another key reject, counted down by each one. Each tick reads the layout
  // ahead of its usage round, so a counter shared with the layout would spend on that read a refusal meant for the
  // round.
  refusedStoreReads: number
  // How many of the store's next writes reject, counted down by each one.
  refusedStoreWrites: number
  // How long a process waits for the clock, read at each call, so a test can raise events while a git read is under
  // way.
  runDelayMs: number
  // Each request the mod sent, oldest first.
  requests: Request[]
  // Each process the mod ran, oldest first.
  runs: Run[]
  // The answers of the steps to come, oldest first.
  steps: StepAnswer[]
  // The plugin's store, which each session of the account shares. A test writes to it as a second session would.
  store: Map<string, unknown>
  // The kind of breakdown that each call of `session.usage` asked for, oldest first, null for a call that asked for
  // none.
  usageAsks: (ContextBreakdownDetail | null)[]
}

const NO_TOKENS: SessionUsage = { context: { window: 1000000 }, rateLimits: [], startedAt: CLOCK_START }

// A clean checkout of `feat/x` with its origin on GitHub.
export const CHECKOUT: HostOptions = {
  cwd: '/w/app',
  dirs: ['/w/app'],
  git: { dirs: '.git\n.git\n', stash: '0\n', status: '# branch.head feat/x\n', sync: '0\t0\n' },
  remote: 'git@github.com:acme/app.git',
}

export const TOKENS = {
  context: { percent: 41, tokens: 412000, window: 1000000 },
  rateLimits: [],
  startedAt: 1794996000000,
}

// The engine refuses a read whose answer would be larger, with or without a length.
const READ_LIMIT_BYTES = 4194304

// A path with no file of the test gets no answer, so the call rejects as it does for a missing file.
function fileBytes(files: Readonly<Record<string, string>>, path: string): Uint8Array {
  const text = files[path]
  if (text === undefined) {
    throw new Error(`no file ${path}`)
  }
  return new TextEncoder().encode(text)
}

// The paths below `dir`, each cut to its first part below it.
function children(paths: Iterable<string>, dir: string): Set<string> {
  const prefix = `${dir}/`
  const below = [...paths].filter(path => path.startsWith(prefix))

  return new Set(below.map(path => path.slice(prefix.length).split('/')[0] ?? ''))
}

// Each git call by the subcommand and the option that tell it from the others. The call of `git_lines` puts
// `-c diff.relative=false` where the others hold their subcommand, so its option `--numstat` tells it.
function gitCall(argv: readonly string[]): GitCall | null {
  const [, command] = argv
  if (argv.includes('--numstat')) {
    return 'diff'
  }
  if (command === 'log') {
    return 'log'
  }
  if (command === 'rev-parse' && argv.includes('--git-dir')) {
    return 'dirs'
  }
  if (command === 'rev-parse' && argv.includes('--abbrev-ref')) {
    return 'head'
  }
  if (command === 'rev-list') {
    return argv.includes('refs/stash') ? 'stash' : 'sync'
  }
  if (command === 'status') {
    return 'status'
  }
  return command === 'ls-files' ? 'unmerged' : null
}

function ranWith(stdout: string): ProcessRunResult {
  return { exitCode: 0, isStderrTruncated: false, isStdoutTruncated: false, stderr: '', stdout }
}

export function fakeHost(on: On, options: HostOptions = {}): FakeHost {
  const clock = mock.clock(on, { now: CLOCK_START })
  const host: FakeHost = {
    afterRead: () => undefined,
    agents: [...(options.agents ?? [])],
    answers: { ...options.answers },
    changes: {},
    clock,
    commands: [],
    credential: options.credential ?? null,
    cwd: options.cwd ?? null,
    dirs: new Set(options.dirs),
    drawnRows: [],
    files: { ...options.files },
    git: { ...options.git },
    handleAsks: 0,
    heldLayoutReadMs: 0,
    listReads: 0,
    model: options.model ?? 'claude-fable-5-2',
    opens: [],
    placement: { isPlaced: true },
    reads: [],
    refusedLayoutReads: 0,
    refusedStoreReads: 0,
    refusedStoreWrites: 0,
    requests: [],
    runDelayMs: 0,
    runs: [],
    steps: [],
    store: new Map(),
    usageAsks: [],
  }
  const { files } = host
  const readDelayMs = options.readDelayMs ?? 0
  const { remote, transcriptPath = '', usage = NO_TOKENS, usageDelayMs = 0 } = options
  const exists = (path: string) =>
    files[path] !== undefined || host.dirs.has(path) || children([...Object.keys(files), ...host.dirs], path).size > 0
  const env = options.env ?? {}
  const unreadable = new Set(options.unreadableEnv)
  // `mock.env` answers each name, and a read rejects only where no hook answers it.
  on('env.get', (_, e) => {
    if (unreadable.has(e.name)) {
      throw new Error(`no read of ${e.name}`)
    }
    return { value: env[e.name] }
  })

  // The engine keeps a value as JSON, so a reader never holds the object that the writer passed.
  on('store.get', async (_, e) => {
    if (e.key === LAYOUT_KEY && host.refusedLayoutReads > 0) {
      host.refusedLayoutReads -= 1
      throw new Error('no store call')
    }
    if (e.key !== LAYOUT_KEY && host.refusedStoreReads > 0) {
      host.refusedStoreReads -= 1
      throw new Error('no store call')
    }
    const value = host.store.get(e.key)
    const heldMs = e.key === LAYOUT_KEY ? host.heldLayoutReadMs : 0
    if (heldMs > 0) {
      host.heldLayoutReadMs = 0
      await clock.sleep(heldMs)
    }
    return { value }
  })
  on('store.set', (_, e) => {
    if (host.refusedStoreWrites > 0) {
      host.refusedStoreWrites -= 1
      throw new Error('no store call')
    }
    host.store.set(e.key, JSON.parse(JSON.stringify(e.value)))
    return { value: undefined }
  })
  // The mod deletes nothing, and a test can only see a delete that slipped in when the store carries it out.
  on('store.delete', (_, e) => {
    host.store.delete(e.key)
    return { value: undefined }
  })
  on('session.authorize', () => {
    host.handleAsks += 1
    return { value: host.credential === null ? null : { handle: HANDLE, kind: host.credential } }
  })
  on('http.fetch', async (_, e) => {
    const { auth, headers = {}, method = 'GET' } = e.init ?? {}
    host.requests.push({ hasHandle: auth === HANDLE, headers: { ...headers }, method, url: e.url })
    const answer = host.answers[e.url]
    if (answer === undefined) {
      throw new Error(`no answer for ${e.url}`)
    }
    const { delayMs = 0, status, text } = answer
    if (delayMs > 0) {
      await clock.sleep(delayMs)
    }
    return { value: { headers: { ...answer.headers }, ok: status >= 200 && status < 300, status, text } }
  })

  on('command.register', (_, e) => {
    host.commands.push({ immediate: e.immediate === true, name: e.name })
    return { value: { command: e.name } }
  })
  on('ui.open', (_, e) => {
    host.opens.push({ closeOnEscape: e.closeOnEscape === true, focus: e.focus === true, id: e.id })
    return { value: host.placement }
  })
  // The ring moves onto an element that the mod drew, and a hook that names no plugin hears the test's own alone.
  on('ui.focus', { plugin: '*' }, () => ({}))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => ({ changed: [...e.changed] }))
  on('classic.SessionStart', () => ({}))
  on('classic.PostModelSwitch', () => ({}))
  on('classic.CwdChanged', () => ({}))
  on('classic.SubagentStart', () => ({}))
  on('agent.list', () => {
    host.listReads += 1
    return { value: [...host.agents] }
  })
  // The engine's own row, beneath the mod's hook, so a test sees the body that the mod set or its absence.
  on('ui.render', { component: 'AgentRow' }, (_, e, next) => {
    host.drawnRows.push(e.props)
    return next(e)
  })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('tool.call', () => ({ result: null, text: '' }))
  on('session.cwd', () => {
    if (host.cwd === null) {
      throw new Error('no directory')
    }
    return { value: host.cwd }
  })
  on('session.repo', () => ({
    value: remote === undefined ? null : { internal: false, name: null, remote, root: host.cwd ?? '/' },
  }))
  on('process.run', async (_, e) => {
    host.runs.push({ argv: e.argv, cwd: e.init?.cwd ?? null })
    if (host.runDelayMs > 0) {
      await clock.sleep(host.runDelayMs)
    }
    const call = gitCall(e.argv)
    const answer = call === null ? undefined : host.git[call]
    if (answer === undefined) {
      throw new Error(`no answer for ${e.argv.join(' ')}`)
    }
    return { value: typeof answer === 'string' ? ranWith(answer) : answer }
  })
  on('fs.exists', (_, e) => ({ value: exists(e.path) }))
  on('fs.list', (_, e) => {
    if (!exists(e.path)) {
      throw new Error(`no directory ${e.path}`)
    }
    const names = children([...Object.keys(files), ...host.dirs], e.path)

    return {
      value: [...names].map(name => ({
        isLink: false,
        kind: files[`${e.path}/${name}`] === undefined ? 'dir' as const : 'file' as const,
        mtimeMs: 0,
        name,
        size: 0,
      })),
    }
  })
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
    on('session.usage', async (_, e) => {
      host.usageAsks.push(e.breakdown ?? null)
      if (usageDelayMs > 0) {
        await clock.sleep(usageDelayMs)
      }
      return { value: usage }
    })
  }
  if (transcriptPath !== null) {
    on('session.info', () => ({ value: { transcriptPath } }))
  }
  on('fs.stat', (_, e) => ({
    value: { isLink: false, kind: 'file', mtimeMs: host.changes[e.path] ?? 0, size: fileBytes(files, e.path).length },
  }))
  on('fs.read', async (_, e) => {
    host.reads.push(e.path)
    const bytes = fileBytes(files, e.path)
    if (readDelayMs > 0) {
      await clock.sleep(readDelayMs)
    }
    const start = e.offset ?? 0
    const end = e.length === undefined ? bytes.length : start + e.length
    const range = bytes.subarray(start, end)
    if (range.length > READ_LIMIT_BYTES) {
      throw new Error(`a read of ${range.length} bytes from ${e.path}`)
    }
    const text = new TextDecoder().decode(range)
    host.afterRead(e.path)

    return { value: text }
  })

  return host
}

// A file written as the client writes one: the text and the change time move together.
export function rewrite(host: FakeHost, path: string, text: string): void {
  host.files[path] = text
  host.changes[path] = host.clock.now()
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

// The compaction starts 33,000 tokens below the window, as the client showed under its windows of 400,000 and
// 1,000,000, so a share against that threshold reads apart from one against the window. The breakdown's own count and
// share are 0, so a chip that took them in place of the tokens of the usage figures reads `(0%)`.
export function contextBreakdown(rawMaxTokens: number): SessionContextBreakdown {
  return {
    agents: [],
    apiUsage: null,
    autocompactSource: 'experiment',
    autoCompactThreshold: rawMaxTokens - 33000,
    categories: [],
    gridRows: [],
    isAutoCompactEnabled: true,
    maxTokens: rawMaxTokens,
    mcpTools: [],
    memoryFiles: [],
    model: 'claude-fable-5-2',
    percentage: 0,
    rawMaxTokens,
    totalTokens: 0,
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

// `/chips` as a person runs it at the prompt.
export async function runChips($: Engine): Promise<CommandRunResult> {
  return $.command.run({
    args: '',
    command: 'chips',
    origin: { kind: 'composer' },
    presentation: { columns: 120, isFullscreen: false },
  })
}

const EDITOR_PROPS: RenderPropsOf['Pane'] = {
  bodyColumns: 100,
  isFocused: true,
  placement: 'dock',
  scroll: { bodyRows: 40, offset: 0 },
  title: 'Chips',
  view: {},
}

export async function mountEditor<P extends RenderSurface>(
  $: Engine, surface: P, props?: Partial<RenderPropsOf['Pane']>,
): Promise<Mounted<P, 'Pane'>>
// Last, because ReturnType reads the last signature, so the helpers of the tests take the terminal's drawing.
export async function mountEditor($: Engine): Promise<Mounted<'terminal', 'Pane'>>
export async function mountEditor($: Engine, surface?: RenderSurface, props: Partial<RenderPropsOf['Pane']> = {}) {
  const mount = <S extends RenderSurface>(on: S) => $.ui.mount({
    component: 'Pane',
    plugin: 'statusline-mod',
    props: { ...EDITOR_PROPS, ...props },
    requestId: 'chips',
    surface: on,
  })

  return surface === undefined ? mount('terminal') : mount(surface)
}

export function bandLayout(lines: readonly Partial<LineLayout>[], glyphs = DEFAULT_LAYOUT.band.glyphs): Layout {
  const [first, second, third] = DEFAULT_LAYOUT.band.lines

  return {
    ...DEFAULT_LAYOUT,
    band: { glyphs, lines: [{ ...first, ...lines[0] }, { ...second, ...lines[1] }, { ...third, ...lines[2] }] },
  }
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
export async function bandRows($: Engine, props: Partial<RenderPropsOf['AbovePrompt']> = {}): Promise<string[][]> {
  const drawn = await drawBand($, props)

  return drawn.filter(element => element.props['maxLines'] === 1).map(row => row.text.split(SEPARATOR.text))
}

export async function bandChips($: Engine, props: Partial<RenderPropsOf['AbovePrompt']> = {}): Promise<string[]> {
  return (await bandRows($, props)).flat()
}

// Each read of the place starts with one call for the git directories.
export function gitReads(host: FakeHost): number {
  return host.runs.filter(run => gitCall(run.argv) === 'dirs').length
}

export function gitRuns(host: FakeHost, call: GitCall): number {
  return host.runs.filter(run => gitCall(run.argv) === call).length
}

// The directory of each location read of an agent's place, oldest first.
export function locationReads(host: FakeHost): (string | null)[] {
  return host.runs.filter(run => gitCall(run.argv) === 'head').map(run => run.cwd)
}

// A running Explore agent in `/w/app` that started as the clock did.
export function agentInfo(known: Partial<AgentInfo>): AgentInfo {
  return {
    cwd: '/w/app',
    description: 'List repo files',
    hasRow: true,
    id: 'a1',
    kind: 'local_agent',
    label: 'List repo files',
    startTime: CLOCK_START,
    status: 'running',
    taskStatus: 'running',
    tokenCount: 0,
    tokenSamples: [],
    type: 'Explore',
    ...known,
  }
}

// The body that reached the engine's own row, undefined where the mod left the row to the engine.
export async function rowBody(
  $: Engine, host: FakeHost, props: Partial<RenderPropsOf['AgentRow']> = {},
): Promise<string | undefined> {
  const seen = host.drawnRows.length
  const ui = await $.ui.mount({
    component: 'AgentRow',
    plugin: 'statusline-mod',
    props: { ...agentInfo({}), columns: 144, isHidden: false, rowIds: ['a1'], ...props },
    surface: 'terminal',
  })
  await ui.unmount()
  // A row that reached no hook would read as one with no body.
  expect(host.drawnRows.length).toBeGreaterThan(seen)

  return host.drawnRows.at(-1)?.body
}

// A span of the band found by its exact text, so the row that holds it is passed over.
export async function spanColor($: Engine, text: string): Promise<unknown> {
  const drawn = await drawBand($)

  return drawn.find(element => element.text === text && element.props['maxLines'] === undefined)?.props['color']
}
