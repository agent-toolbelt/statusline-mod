export type Options = {
  gitTimeoutMs: number
  hasAgentRows: boolean
  hasLinks: boolean
  hasUsageLine: boolean
  hiddenAgentChips: ReadonlySet<string>
  hiddenChips: ReadonlySet<string>
  usageIntervalSeconds: number
}

function positive(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

// The chip lists are text fields, because a list field gets no row in /config.
function names(value: unknown): ReadonlySet<string> {
  const text = typeof value === 'string' ? value : ''

  return new Set(text.split(',').map(name => name.trim()).filter(name => name !== ''))
}

// The client fills in the manifest's defaults before it hands the options over, so a fallback below is for a number
// that is not above zero. The git budget then reads as its default, and the fetch interval as zero, which stops the
// fetches.
export function readOptions(raw: Readonly<Record<string, unknown>>): Options {
  return {
    gitTimeoutMs: positive(raw['git_timeout_ms']) ?? 500,
    hasAgentRows: raw['agent_rows'] !== false,
    hasLinks: raw['links'] !== false,
    hasUsageLine: raw['usage_line'] === true,
    hiddenAgentChips: names(raw['hidden_agent_chips']),
    hiddenChips: names(raw['hidden_chips']),
    usageIntervalSeconds: positive(raw['usage_fetch_interval_seconds']) ?? 0,
  }
}
