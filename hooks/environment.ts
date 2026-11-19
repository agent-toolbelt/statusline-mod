export type EnvVars = Readonly<Record<string, string | undefined>>

function isSet(value: string | undefined): value is string {
  return value !== undefined && value !== ''
}

// The agent rows carry escape codes that the mod writes itself, so the mod applies these variables itself.
export function hasColor(env: EnvVars): boolean {
  return isSet(env['FORCE_COLOR']) || !isSet(env['NO_COLOR'])
}

// The engine draws a plain link on these terminals alone. Elsewhere it writes the address out after the text.
const LINK_TERMINALS: ReadonlySet<string> = new Set(['ghostty', 'iTerm.app', 'vscode'])

export function hasTerminalLinks(env: EnvVars): boolean {
  const forced = env['FORCE_HYPERLINK']
  if (isSet(forced)) {
    return forced !== '0' && forced !== 'false'
  }
  return LINK_TERMINALS.has(env['TERM_PROGRAM'] ?? '')
}

// The values that the client takes for on, after a trim and in any case.
const ON: ReadonlySet<string> = new Set(['1', 'on', 'true', 'yes'])

function isOn(value: string | undefined): boolean {
  return ON.has(value?.trim().toLowerCase() ?? '')
}

// The client treats both hosts as first party.
function isFirstParty(url: string): boolean {
  const address = url.replace(/\/+$/, '').toLowerCase()

  return address === 'https://api.anthropic.com' || address === 'https://api.claude.com'
}

// An empty base URL reads as the stock API, so a stray variable does not hide the usage line. A provider flag is on
// for the values that the client takes for on, because the mod and the client must agree on where the session's
// requests go. Where the two still disagree, the engine's answer to `authorize()` is the guard: it hands out no
// handle for a third-party provider. No token variable takes part, because reading one would bring a secret into
// the mod.
export function isCustomEndpoint(env: EnvVars): boolean {
  const base = env['ANTHROPIC_BASE_URL']?.trim() ?? ''

  return (base !== '' && !isFirstParty(base)) || isOn(env['CLAUDE_CODE_USE_BEDROCK']) ||
    isOn(env['CLAUDE_CODE_USE_VERTEX'])
}

export function homeDir(env: EnvVars): string | null {
  const home = env['HOME']
  const profile = env['USERPROFILE']

  return isSet(home) ? home : isSet(profile) ? profile : null
}

// Windows takes a forward slash as a separator too, so one join serves both.
export function configPath(env: EnvVars): string | null {
  const configDir = env['CLAUDE_CONFIG_DIR']
  const dir = isSet(configDir) ? configDir : homeDir(env)

  return dir === null ? null : `${dir}/.claude.json`
}
