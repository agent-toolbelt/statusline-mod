import type {
  EngineInterface, Register, SessionContextUsage, SessionRateLimit, TurnStepInput, TurnUsage,
} from 'claude-code'

import type { EnvFacts, LiveWindow, RemoteLink, SessionFacts } from '../types/index.d.ts'
import { renderBand } from './band.tsx'
import { refreshAgents, refreshOnTrigger, refreshPlace } from './collect.ts'
import type { LastDraw } from './editor.tsx'
import { closeField, keyInEditor, openEditor, pointerInEditor, renderEditor } from './editor.tsx'
import type { EnvVars } from './environment.ts'
import { configPath, hasColor, hasTerminalLinks, homeDir, isCustomEndpoint } from './environment.ts'
import { dropMeasured, usageRound } from './fetch.ts'
import { parseRemote } from './git.ts'
import { time } from './json.ts'
import { LAYOUT_KEY, toLayout } from './layout.ts'
import { cacheLifetime } from './lines.ts'
import type { Options } from './options.ts'
import { readOptions } from './options.ts'
import { renderAgentRow } from './row.ts'
import type { Order } from './state.ts'
import { EMPTY_SESSION, makeOrder, UNREAD_ENV, updateSession, writeEnv, writeLayout, writeNow } from './state.ts'
import { readSeed } from './transcript.ts'

const TICK_MS = 10000
const CONVERSATION_CHANGES: ReadonlySet<string> = new Set(['clear', 'fork', 'resume'])
const FILE_TOOLS: ReadonlySet<string> = new Set(['Bash', 'Edit', 'NotebookEdit', 'Write'])

// Each change of the conversation raises it, so a seed that was ordered before the change knows it is stale.
let conversation = 0

function unset(value: Promise<string | undefined>): Promise<string | undefined> {
  return value.catch(() => undefined)
}

// A variable that cannot be read may still name a gateway. Read as unset, it would pass the session for one on the
// stock API, and a usage round would send the client's credential to api.anthropic.com. null stands for such a read.
async function readEndpointVars($: EngineInterface): Promise<EnvVars | null> {
  try {
    return {
      ANTHROPIC_BASE_URL: await $.env.get('ANTHROPIC_BASE_URL'),
      CLAUDE_CODE_USE_BEDROCK: await $.env.get('CLAUDE_CODE_USE_BEDROCK'),
      CLAUDE_CODE_USE_VERTEX: await $.env.get('CLAUDE_CODE_USE_VERTEX'),
    }
  } catch {
    return null
  }
}

async function readEnvironment($: EngineInterface): Promise<EnvFacts> {
  const endpoint = await readEndpointVars($)
  const vars: EnvVars = {
    CLAUDE_CONFIG_DIR: await unset($.env.get('CLAUDE_CONFIG_DIR')),
    FORCE_COLOR: await unset($.env.get('FORCE_COLOR')),
    FORCE_HYPERLINK: await unset($.env.get('FORCE_HYPERLINK')),
    HOME: await unset($.env.get('HOME')),
    NO_COLOR: await unset($.env.get('NO_COLOR')),
    TERM_PROGRAM: await unset($.env.get('TERM_PROGRAM')),
    USERPROFILE: await unset($.env.get('USERPROFILE')),
  }

  return {
    configPath: configPath(vars),
    hasColor: hasColor(vars),
    hasTerminalLinks: hasTerminalLinks(vars),
    home: homeDir(vars),
    isCustomEndpoint: endpoint === null || isCustomEndpoint(endpoint),
  }
}

type Context = Pick<SessionContextUsage, 'percent' | 'tokens' | 'window'>
type Measured = Pick<SessionFacts, 'contextPercent' | 'contextTokens' | 'contextWindow' | 'liveSession' | 'liveWeek'>

function liveWindow(limits: readonly SessionRateLimit[], kind: string): LiveWindow | null {
  const limit = limits.find(one => one.kind === kind)
  if (limit === undefined) {
    return null
  }
  return { percent: limit.percentUsed, resetsAt: time(limit.resetsAt) }
}

// A window of another kind, such as a gateway's spend limit, gets no chip.
function measured(context: Context, limits: readonly SessionRateLimit[]): Measured {
  return {
    contextPercent: context.percent ?? null,
    contextTokens: context.tokens ?? null,
    contextWindow: context.window,
    liveSession: liveWindow(limits, 'five_hour'),
    liveWeek: liveWindow(limits, 'seven_day'),
  }
}

async function readModel($: EngineInterface): Promise<void> {
  const model = await $.session.model()
  await updateSession($, facts => ({ ...facts, model }))
}

// `summary` estimates the breakdown locally and sends no request, where `full` sends a token-count request per tool and
// memory file. The client moves its compaction window inside a session with no event, as it can behind the first
// response, so each read takes the window again.
async function readUsage($: EngineInterface): Promise<void> {
  const { context, rateLimits, startedAt } = await $.session.usage({ breakdown: 'summary' })
  const compactWindow = context.breakdown?.rawMaxTokens ?? null
  await updateSession($, facts => ({ ...facts, ...measured(context, rateLimits), compactWindow, startedAt }))
}

// A transcript is never newer than a step this process saw, so a seed lands only where no step has landed yet, and
// only in the conversation that ordered its fill.
async function seedSession(
  $: EngineInterface, transcriptPath: () => Promise<string>, orderedIn: number,
): Promise<void> {
  const seed = await readSeed($, await transcriptPath())
  if (seed !== null) {
    await updateSession($, facts => {
      const isFresh = facts.lastStepAt === null && conversation === orderedIn

      return isFresh ? { ...facts, ...seed } : facts
    })
  }
}

// The caller reads `orderedIn` before its first wait. Read here, after the two engine reads, the number would
// already be that of a conversation that began during them.
async function fillSession(
  $: EngineInterface, transcriptPath: () => Promise<string>, orderedIn: number,
): Promise<void> {
  await readModel($).catch(() => undefined)
  await readUsage($).catch(() => undefined)
  await seedSession($, transcriptPath, orderedIn).catch(() => undefined)
}

async function tick($: EngineInterface): Promise<void> {
  await $.clock.now().then(time => writeNow($, time)).catch(() => undefined)
}

// A read that the store refuses rejects to the caller, so the state keeps its layout. Read as a missing value, the
// refusal would give the default layout, which shows the account chip that the held layout may hide.
async function loadLayout($: EngineInterface): Promise<void> {
  await writeLayout($, toLayout(await $.store.get(LAYOUT_KEY)))
}

// The origin's address can carry a user and a token, and each installed mod reads the state. The address ends here,
// and the link parsed from it is what the reads and the state carry.
async function readRemote($: EngineInterface): Promise<RemoteLink | null> {
  const repo = await $.session.repo().catch(() => null)
  const remote = repo?.remote ?? null

  return remote === null ? null : parseRemote(remote)
}

async function readPlaceOf($: EngineInterface, gitTimeoutMs: number, cwd: string): Promise<void> {
  await refreshPlace($, gitTimeoutMs, { cwd, link: await readRemote($) })
}

// The start and the timer run outside any agent's hook, so `session.cwd` answers the session's own directory there.
async function readSessionPlace($: EngineInterface, gitTimeoutMs: number): Promise<void> {
  const [cwd, link] = await Promise.all([$.session.cwd(), readRemote($)])
  await refreshPlace($, gitTimeoutMs, { cwd, link })
}

// With the rows off no row shows an agent's place, so no directory is read for one.
function startAgentRead($: EngineInterface, options: Options): void {
  if (options.hasAgentRows) {
    void refreshAgents($, options.gitTimeoutMs).catch(() => undefined)
  }
}

function startTick($: EngineInterface, options: Options, env: EnvFacts, inOrder: Order): void {
  try {
    $.clock.every(TICK_MS, () => {
      void tick($)
      void inOrder(() => loadLayout($)).catch(() => undefined)
      void readSessionPlace($, options.gitTimeoutMs).catch(() => undefined)
      void usageRound($, options, env).catch(() => undefined)
      startAgentRead($, options)
    })
  } catch {
    // Without the timer the band still moves with each event that writes a fact.
  }
}

// The rounds take the environment that this start read. The state's copy can be an earlier start's, because the
// write here can fail.
async function startWork($: EngineInterface, options: Options, inOrder: Order): Promise<void> {
  const orderedIn = conversation
  // The layout can hide `usage_account`, and the first usage round starts after the environment read, so this read ends
  // before a usage answer can draw.
  await inOrder(() => loadLayout($)).catch(() => undefined)
  // A session whose environment cannot be read may be behind a gateway. The unread facts name a custom endpoint, so
  // the rounds ask nothing, and the timer, the place read and the fill still start.
  const env = await readEnvironment($).catch(() => UNREAD_ENV)
  await writeEnv($, env).catch(() => undefined)
  startTick($, options, env, inOrder)
  void readSessionPlace($, options.gitTimeoutMs).catch(() => undefined)
  // The two windows outlive a reload, and after one the mod cannot name the login that they were measured for. A
  // window in the state is thus one that the engine reported since this start.
  await dropMeasured($).catch(() => undefined)
  void usageRound($, options, env).catch(() => undefined)
  await fillSession($, async () => (await $.session.info()).transcriptPath, orderedIn)
  await tick($)
}

// The facts of the earlier conversation leave before the event returns. The fill can read megabytes of transcript, so
// neither this event nor the start waits for it.
async function changeConversation($: EngineInterface, transcriptPath: string): Promise<void> {
  conversation += 1
  const orderedIn = conversation
  await updateSession($, () => EMPTY_SESSION).catch(() => undefined)
  void fillSession($, async () => transcriptPath, orderedIn)
}

// A step that wrote no cache runs on the lifetime of the write before it.
async function storeStep(
  $: EngineInterface, step: TurnStepInput, usage: TurnUsage, startedAt: number | null,
): Promise<void> {
  const lifetime = cacheLifetime(usage.ephemeral_1h_input_tokens ?? null, usage.ephemeral_5m_input_tokens ?? null)
  await updateSession($, facts => ({
    ...facts,
    cacheCreation: usage.cache_creation_input_tokens,
    cacheRead: usage.cache_read_input_tokens,
    cacheTtlMs: lifetime ?? facts.cacheTtlMs,
    effort: typeof step.effort === 'string' ? step.effort : null,
    input: usage.input_tokens,
    lastStepAt: startedAt,
    model: usage.model,
  }))
}

export const register: Register = (on, userConfig) => {
  const options = readOptions(userConfig)
  const { gitTimeoutMs } = options
  const inOrder = makeOrder()
  const lastDraw: LastDraw = { isTerminalWithoutKeys: false }

  // The band starts first, so a refused registration rejects the hook, which the client names, and the band still runs.
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    void startWork($, options, inOrder)
    await $.command.register({ description: 'Edit the chips of the status line', immediate: true, name: 'chips' })

    return result
  })

  // The band shows the main conversation, so an event that an agent raised changes nothing.
  on('classic.SessionStart', async ($, e, next) => {
    const result = await next(e)
    if (e.agent_id === undefined && CONVERSATION_CHANGES.has(e.source)) {
      await changeConversation($, e.transcript_path)
    }
    return result
  })

  // The cache lifetime runs from the request, so the age counts from the clock read before it. The engine measures
  // the context only at the end of a turn, so each step reads it, and the context chip follows a long turn.
  on('turn.step', async function* ($, e, next) {
    const startedAt = await $.clock.now().catch(() => null)
    const result = yield* next(e)
    if (e.agentId === undefined && result.usage !== null) {
      await storeStep($, e, result.usage, startedAt).catch(() => undefined)
      await readUsage($).catch(() => undefined)
    }
    return result
  })

  // The event carries no breakdown, so the compaction window of the last read stays. A model's window of another size
  // comes from another model, whose compaction window the read behind the next step brings, and until then the chip
  // shows the client's share.
  on('session.measure', async ($, e, next) => {
    const result = await next(e)
    await updateSession($, facts => ({
      ...facts,
      ...measured(e.context, e.rateLimits),
      compactWindow: e.context.window === facts.contextWindow ? facts.compactWindow : null,
    })).catch(() => undefined)

    return result
  })

  // The engine's own model read can still answer the earlier model while this hook runs, so the event's id is the one
  // the band takes.
  on('classic.PostModelSwitch', async ($, e, next) => {
    const result = await next(e)
    await updateSession($, facts => ({ ...facts, model: e.to_model })).catch(() => undefined)

    return result
  })

  // The band shows the main conversation's directory, so an agent's change of directory reads nothing.
  on('classic.CwdChanged', async ($, e, next) => {
    const result = await next(e)
    if (e.agent_id === undefined) {
      void readPlaceOf($, gitTimeoutMs, e.new_cwd).catch(() => undefined)
    }
    return result
  })

  // A new agent's place would wait for the next tick without this read.
  on('classic.SubagentStart', async ($, e, next) => {
    const result = await next(e)
    startAgentRead($, options)

    return result
  })

  // Inside an agent's hook `session.cwd` answers the agent's directory, which the trigger compares with the state's.
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    void refreshOnTrigger($, gitTimeoutMs, e.agentId !== undefined).catch(() => undefined)

    return result
  })

  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    if (FILE_TOOLS.has(e.tool)) {
      void refreshOnTrigger($, gitTimeoutMs, e.agentId !== undefined).catch(() => undefined)
    }
    return result
  })

  on('command.run', { command: 'chips' }, $ => openEditor($))

  on(
    'ui.key',
    { component: 'Pane', requestId: 'chips', key: ['down', 'escape', 'left', 'right', 'up'] },
    ($, e, next) => keyInEditor($, e, next, inOrder),
  )

  // A person can close the pane with an open field, by its close mark or by ctrl+x x, and without this close of the
  // field the next `/chips` would draw the field in the place of the keys.
  on('ui.close', { id: 'chips' }, async ($, e, next) => {
    const result = await next(e)
    void inOrder(() => closeField($)).catch(() => undefined)

    return result
  })

  on('ui.render', { component: 'AbovePrompt' }, ($, e, next) => renderBand($, e, next, options))
  on('ui.render', { component: 'AgentRow' }, ($, e, next) => renderAgentRow($, e, next, options))
  on('ui.render', { component: 'Pane', requestId: 'chips' }, ($, e) => renderEditor($, e, options, inOrder, lastDraw))

  // The mod's own surface module is the one sender, so the data is an act as that module posts it.
  on('ui.message', { requestId: 'chips' }, ($, e) => pointerInEditor($, e.data, lastDraw, inOrder))
}
