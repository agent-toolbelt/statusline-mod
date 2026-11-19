import type { EngineInterface } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { readSeed } from './transcript.ts'

// Reads go by byte range, as the engine's do, so a tail can start inside a row.
function fileHost(text: string): EngineInterface {
  const bytes = new TextEncoder().encode(text)
  const fs = {
    read: async (_path: string, range: { length: number; offset: number }) =>
      new TextDecoder().decode(bytes.subarray(range.offset, range.offset + range.length)),
    stat: async () => ({ isLink: false, kind: 'file', mtimeMs: 0, size: bytes.length }),
  }

  return { fs } as unknown as EngineInterface
}

function userRows(count: number): string {
  const row = `{"type":"user","message":{"role":"user","content":"${'u'.repeat(1000)}"}}`

  return Array.from({ length: count }, () => row).join('\n')
}

test('the seed takes the last main row and walks back for the lifetime', async () => {
  const text = [
    '{"type":"assistant","timestamp":"2026-11-18T09:50:00.000Z","isSidechain":false,"message":{"role":"assistant",' +
      '"usage":{"input_tokens":5,"cache_read_input_tokens":100,"cache_creation_input_tokens":500,' +
      '"cache_creation":{"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":500}}}}',
    '{"type":"assistant","timestamp":"2026-11-18T09:55:00.000Z","isSidechain":true,"message":{"role":"assistant",' +
      '"usage":{"input_tokens":7,"cache_read_input_tokens":40,"cache_creation_input_tokens":300,' +
      '"cache_creation":{"ephemeral_5m_input_tokens":300,"ephemeral_1h_input_tokens":0}}}}',
    '{"type":"assistant","timestamp":"2026-11-18T10:00:00.000Z","isSidechain":false,"effort":"high",' +
      '"message":{"role":"assistant","usage":{"input_tokens":2,"cache_read_input_tokens":900,' +
      '"cache_creation_input_tokens":0,' +
      '"cache_creation":{"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":0}}}}',
  ].join('\n')

  expect(await readSeed(fileHost(text), '/session.jsonl')).toEqual({
    cacheCreation: 0,
    cacheRead: 900,
    cacheTtlMs: 3600000,
    effort: 'high',
    input: 2,
    lastStepAt: 1794996000000,
  })
})

test('a transcript that ends in a row of an API error gives the seed of the request before it', async () => {
  const text = [
    '{"type":"assistant","timestamp":"2026-11-18T10:00:00.000Z","message":{"role":"assistant",' +
      '"usage":{"input_tokens":2,"cache_read_input_tokens":900,"cache_creation_input_tokens":500,' +
      '"cache_creation":{"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":500}}}}',
    '{"type":"assistant","timestamp":"2026-11-18T10:02:00.000Z","isApiErrorMessage":true,' +
      '"message":{"role":"assistant","usage":{"input_tokens":0,"cache_read_input_tokens":0,' +
      '"cache_creation_input_tokens":0}}}',
  ].join('\n')

  expect(await readSeed(fileHost(text), '/session.jsonl')).toEqual({
    cacheCreation: 500,
    cacheRead: 900,
    cacheTtlMs: 3600000,
    effort: null,
    input: 2,
    lastStepAt: 1794996000000,
  })
})

test('a tail that starts inside a row grows until it holds one', async () => {
  const row = '{"type":"assistant","timestamp":"2026-11-18T10:00:00.000Z","message":{"role":"assistant",' +
    `"content":[{"type":"text","text":"${'a'.repeat(100 * 1024)}"}]}}`
  const host = fileHost(`${row}\n${userRows(10)}\n`)

  expect((await readSeed(host, '/session.jsonl'))?.lastStepAt).toBe(1794996000000)
})

test('the scan grows for the lifetime alone', async () => {
  const written = '{"type":"assistant","timestamp":"2026-11-18T09:00:00.000Z","message":{"role":"assistant",' +
    '"usage":{"input_tokens":3,"cache_read_input_tokens":0,"cache_creation_input_tokens":200,' +
    '"cache_creation":{"ephemeral_5m_input_tokens":200,"ephemeral_1h_input_tokens":0}}}}'
  const last = '{"type":"assistant","timestamp":"2026-11-18T10:00:00.000Z","message":{"role":"assistant",' +
    '"usage":{"input_tokens":2,"cache_read_input_tokens":900,"cache_creation_input_tokens":0,' +
    '"cache_creation":{"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":0}}}}'
  const host = fileHost(`${written}\n${userRows(150)}\n${last}\n`)

  expect(await readSeed(host, '/session.jsonl')).toMatchObject({ cacheTtlMs: 300000, lastStepAt: 1794996000000 })
})
