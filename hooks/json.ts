export type Json = Readonly<Record<string, unknown>>

// The state holds JSON data, so two values with the same text are the same value. Keys in a different order read as a
// change, which costs one write and never keeps a stale value.
export function isSame(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function nonEmptyText(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

export function number(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function object(value: unknown): Json | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : null
}

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

export function time(value: unknown): number | null {
  const at = typeof value === 'string' ? Date.parse(value) : NaN

  return Number.isFinite(at) ? at : null
}
