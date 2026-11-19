import type { EngineInterface } from 'claude-code'

import type { SessionFacts } from '../types/index.d.ts'
import type { Json } from './json.ts'
import { number, object, parseJson, text, time } from './json.ts'
import { cacheLifetime } from './lines.ts'

type Seed = Pick<SessionFacts, 'cacheCreation' | 'cacheRead' | 'cacheTtlMs' | 'effort' | 'input' | 'lastStepAt'>
type Scan = { isComplete: boolean; seed: Seed | null }

const FIRST_TAIL = 64 * 1024
// The engine reads no more than this in one call.
const LAST_TAIL = 4 * 1024 * 1024

function usageOf(row: Json): Json | null {
  return object(object(row['message'])?.['usage'])
}

// A row may carry its role on itself instead of on its message.
function stepTime(row: Json): number | null {
  if (object(row['message'])?.['role'] !== 'assistant' && row['role'] !== 'assistant') {
    return null
  }
  return time(row['timestamp'])
}

function lifetime(row: Json): number | null {
  const written = object(usageOf(row)?.['cache_creation'])

  return cacheLifetime(number(written?.['ephemeral_1h_input_tokens']), number(written?.['ephemeral_5m_input_tokens']))
}

function stepSeed(row: Json, lastStepAt: number): Seed {
  const usage = usageOf(row)

  return {
    cacheCreation: number(usage?.['cache_creation_input_tokens']),
    cacheRead: number(usage?.['cache_read_input_tokens']),
    cacheTtlMs: null,
    effort: text(row['effort']),
    input: number(usage?.['input_tokens']),
    lastStepAt,
  }
}

// A step that wrote no cache still runs on the lifetime of the write before it, so the walk goes on past the step
// until it meets a write. A failed request leaves an assistant row with a usage of zeros. Taken for the last step, it
// would show an empty cache and an age that starts at the error, so the walk passes over it.
function parseTail(text: string, isCut: boolean): Scan {
  const lines = text.split('\n')
  let seed: Seed | null = null
  for (let at = lines.length - 1; at >= (isCut ? 1 : 0); at -= 1) {
    const row = object(parseJson(lines[at] ?? ''))
    if (row === null || row['isApiErrorMessage'] === true || row['isSidechain'] === true) {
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

// The facts sit near the end of the file, but one large row after them can hide them from a small read, so the read
// grows until the scan holds them.
export async function readSeed($: EngineInterface, path: string): Promise<Seed | null> {
  try {
    const { size } = await $.fs.stat(path)
    for (let tail = FIRST_TAIL; ; tail = Math.min(tail * 2, LAST_TAIL)) {
      const offset = Math.max(size - tail, 0)
      // A read that starts past the head of the file can begin in the middle of a row.
      const scan = parseTail(await $.fs.read(path, { length: size - offset, offset }), offset > 0)
      if (scan.isComplete || offset === 0 || tail >= LAST_TAIL) {
        return scan.seed
      }
    }
  } catch {
    return null
  }
}
