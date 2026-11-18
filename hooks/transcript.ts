import type { EngineInterface } from 'claude-code'

import type { SessionFacts } from '../types/index.d.ts'

export type Seed = Pick<SessionFacts, 'cacheCreation' | 'cacheRead' | 'cacheTtlMs' | 'effort' | 'input' | 'lastStepAt'>
export type Scan = { isComplete: boolean; seed: Seed | null }

const FIRST_TAIL = 64 * 1024
// The engine reads no more than this in one call.
const LAST_TAIL = 4 * 1024 * 1024
const FIVE_MINUTES = 300000
const ONE_HOUR = 3600000

type Row = Readonly<Record<string, unknown>>

function asRow(value: unknown): Row | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Row) : null
}

function parseRow(line: string): Row | null {
  try {
    return asRow(JSON.parse(line))
  } catch {
    return null
  }
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function usageOf(row: Row): Row | null {
  return asRow(asRow(row['message'])?.['usage'])
}

// A row may carry its role on itself instead of on its message.
function stepTime(row: Row): number | null {
  if (asRow(row['message'])?.['role'] !== 'assistant' && row['role'] !== 'assistant') {
    return null
  }
  const time = typeof row['timestamp'] === 'string' ? Date.parse(row['timestamp']) : NaN

  return Number.isFinite(time) ? time : null
}

// A row that wrote both lifetimes counts as the longer one, because the cache is gone for certain only past it.
function lifetime(row: Row): number | null {
  const written = asRow(usageOf(row)?.['cache_creation'])
  if ((count(written?.['ephemeral_1h_input_tokens']) ?? 0) > 0) {
    return ONE_HOUR
  }
  if ((count(written?.['ephemeral_5m_input_tokens']) ?? 0) > 0) {
    return FIVE_MINUTES
  }
  return null
}

function stepSeed(row: Row, lastStepAt: number): Seed {
  const usage = usageOf(row)

  return {
    cacheCreation: count(usage?.['cache_creation_input_tokens']),
    cacheRead: count(usage?.['cache_read_input_tokens']),
    cacheTtlMs: null,
    effort: typeof row['effort'] === 'string' ? row['effort'] : null,
    input: count(usage?.['input_tokens']),
    lastStepAt,
  }
}

// A step that wrote no cache still runs on the lifetime of the write before it, so the walk goes on past the step
// until it meets a write.
export function parseTail(text: string, isCut: boolean): Scan {
  const lines = text.split('\n')
  let seed: Seed | null = null
  for (let at = lines.length - 1; at >= (isCut ? 1 : 0); at -= 1) {
    const row = parseRow(lines[at] ?? '')
    if (row === null || row['isSidechain'] === true) {
      continue
    }
    if (seed === null) {
      const time = stepTime(row)
      if (time === null) {
        continue
      }
      seed = stepSeed(row, time)
    }
    const cacheTtlMs = lifetime(row)
    if (cacheTtlMs !== null) {
      return { isComplete: true, seed: { ...seed, cacheTtlMs } }
    }
  }
  return { isComplete: false, seed }
}

// The newest rows sit at the end of the file, so a small tail mostly holds them. A long tool result can push them out
// of it, and the tail then doubles.
export async function readSeed($: EngineInterface, path: string): Promise<Seed | null> {
  try {
    const { size } = await $.fs.stat(path)
    for (let tail = FIRST_TAIL; ; tail = Math.min(tail * 2, LAST_TAIL)) {
      const offset = Math.max(size - tail, 0)
      // A tail that starts inside the file cannot know where its first row began.
      const scan = parseTail(await $.fs.read(path, { length: size - offset, offset }), offset > 0)
      if (scan.isComplete || offset === 0 || tail >= LAST_TAIL) {
        return scan.seed
      }
    }
  } catch {
    return null
  }
}
