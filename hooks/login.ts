import type { EngineInterface } from 'claude-code'

import { nonEmptyText, object, parseJson } from './json.ts'

// The engine reads no more than this in one call.
const PART_BYTES = 4194304
// A larger file is not read, so each change costs a bounded read and parse.
const LARGEST_FILE_BYTES = 33554432
const SETTLED_MS = 2000

// A file that cannot be read gives no id, as a file that names no account does. It says nothing of the login,
// though, so the round can tell the two apart.
export type LoginRead = { id: string | null; isRead: boolean }

const NOT_READ: LoginRead = { id: null, isRead: false }

// The last read that saw one settled version of the file. A text that is no JSON object gives the same answer until
// the file changes, so the record keeps that read as well. The id stays out of the state, which each installed mod
// reads with one call, so a reload of the mod reads the file one time.
let lastRead: { changedAt: number; login: LoginRead; size: number } | null = null

export function forgetLogin(): void {
  lastRead = null
}

// A file that could not be read can come back as a different one with the same size and change time.
function notRead(): LoginRead {
  lastRead = null
  return NOT_READ
}

// The file holds much more of the person's data, an API key among it, and only the two ids may leave here, as a sign
// of a login switch. A login to a second organization of the same account changes the organization id alone. A cut or
// damaged text names no login, so it counts as a file that cannot be read.
function parseLogin(text: string): LoginRead {
  const file = object(parseJson(text))
  if (file === null) {
    return NOT_READ
  }
  const login = object(file['oauthAccount'])
  const accountId = nonEmptyText(login?.['accountUuid'])
  const organizationId = nonEmptyText(login?.['organizationUuid'])
  const id = accountId === null || organizationId === null ? accountId : `${accountId}/${organizationId}`

  return { id, isRead: true }
}

// A part is read as text, and the edge of a part can cut a character of more than one byte, which then reads as
// U+FFFD on each side. Such a character sits inside a JSON string, so the joined text still parses, and the two ids
// are ASCII.
async function readParts($: EngineInterface, path: string, size: number): Promise<string | null> {
  const parts: string[] = []
  for (let offset = 0; offset < size; offset += PART_BYTES) {
    const part = await $.fs.read(path, { length: PART_BYTES, offset }).catch(() => null)
    if (part === null) {
      return null
    }
    parts.push(part)
  }
  return parts.join('')
}

// The answer is null where the file changed during the read. The file is most likely to change in just the moment of
// a login change, so a text of two versions names no login.
export async function readLoginId($: EngineInterface, configPath: string | null): Promise<LoginRead | null> {
  if (configPath === null) {
    return NOT_READ
  }
  const readAt = await $.clock.now()
  const before = await $.fs.stat(configPath).catch(() => null)
  if (before === null || before.kind !== 'file') {
    return notRead()
  }
  if (lastRead !== null && lastRead.size === before.size && lastRead.changedAt === before.mtimeMs) {
    return lastRead.login
  }
  if (before.size > LARGEST_FILE_BYTES) {
    return notRead()
  }
  const text = await readParts($, configPath, before.size)
  if (text === null) {
    return notRead()
  }
  // On a file system with a coarse clock a later write could carry the same change time, and with the same size it
  // leaves both stats equal. A read is settled where it started so long after the change time that no such write can
  // follow.
  const isSettled = readAt - before.mtimeMs >= SETTLED_MS
  // Between two parts of a read that is not settled, such a write gives a text of two versions. A read in parts thus
  // runs a second time, and two texts that differ count as a change during the read.
  if (!isSettled && before.size > PART_BYTES) {
    const again = await readParts($, configPath, before.size)
    if (again === null) {
      return notRead()
    }
    if (again !== text) {
      return null
    }
  }
  const after = await $.fs.stat(configPath).catch(() => null)
  if (after === null) {
    return notRead()
  }
  if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) {
    return null
  }
  const login = parseLogin(text)
  // A read that is not settled keeps no record, so the next call reads the file again.
  lastRead = isSettled ? { changedAt: before.mtimeMs, login, size: before.size } : null

  return login
}
