export type Options = {
  gitTimeoutMs: number
  hasAgentRows: boolean
  hasLinks: boolean
  hasUsageLine: boolean
  usageIntervalSeconds: number
}

function positive(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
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
    usageIntervalSeconds: positive(raw['usage_fetch_interval_seconds']) ?? 0,
  }
}
