// The rounding runs on whole numbers, because a float quotient such as 1.15 lies just below the tie and rounds down.
function oneDecimal(count: number, unit: number): string {
  return String(Math.floor((count + unit / 20) / (unit / 10)) / 10)
}

export function formatTokens(count: number): string {
  if (count < 1000) {
    return String(count)
  }
  if (count < 10000) {
    return `${oneDecimal(count, 1000)}K`
  }
  if (count < 1000000) {
    return `${Math.floor(count / 1000)}K`
  }
  if (count < 10000000) {
    return `${oneDecimal(count, 1000000)}M`
  }
  return `${Math.floor(count / 1000000)}M`
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatDuration(ms: number): string {
  // A time stamp ahead of the clock reads as no time at all.
  const total = Math.floor(Math.max(ms, 0) / 1000)
  if (total < 60) {
    return `${total}s`
  }
  if (total < 3600) {
    return `${Math.floor(total / 60)}m${pad(total % 60)}s`
  }
  if (total < 86400) {
    return `${Math.floor(total / 3600)}h${pad(Math.floor((total % 3600) / 60))}m`
  }
  // A reset that is days away needs no hours, so the days are rounded.
  return `${Math.floor((total + 43200) / 86400)}d`
}

// The mod API gives a model id and no display name. An id outside this form is shown as it is, so a foreign model
// keeps its chip.
export function modelLabel(id: string): string {
  if (!id.startsWith('claude-')) {
    return id
  }
  const parts = id.slice('claude-'.length).replace(/\[[^\]]*\]$/, '').replace(/-\d{8}$/, '').split('-')
  const families = parts.filter(part => /^[a-z]+$/.test(part))
  const numbers = parts.filter(part => /^\d+$/.test(part))
  const [family] = families
  const isReadable = families.length === 1 && numbers.length > 0 && numbers.length + 1 === parts.length
  if (family === undefined || !isReadable) {
    return id
  }
  return `${family.charAt(0).toUpperCase()}${family.slice(1)} ${numbers.join('.')}`
}

// The flags tell max from pro, and the organization type cannot. A named organization such as a team or an
// enterprise then names the plan, even with both flags false.
export function derivePlan(
  organizationType: string | null, hasMax: boolean | null, hasPro: boolean | null,
): string | null {
  if (hasMax === true) {
    return 'max'
  }
  if (hasPro === true) {
    return 'pro'
  }
  const trimmed = organizationType?.trim().toLowerCase() ?? ''
  const organization = trimmed === '' ? null : trimmed.replace(/^claude_/, '')
  if (organization !== null && organization !== 'free') {
    return organization
  }
  if (hasMax === false && hasPro === false) {
    return 'free'
  }
  return organization
}

// A tier such as `default_claude_max_20x` ends in the multiplier that the seat runs at.
function multiplier(tier: string): string | null {
  const lower = tier.trim().toLowerCase()
  const at = lower.lastIndexOf('_')
  const suffix = lower.slice(at + 1)

  return at >= 0 && /^\d+x$/.test(suffix) ? suffix : null
}

export function planLabel(plan: string, tier: string | null): string {
  if (plan === '') {
    return ''
  }
  const label = `${plan.charAt(0).toUpperCase()}${plan.slice(1)}`
  const times = tier === null ? null : multiplier(tier)

  return times === null ? label : `${label} ${times}`
}

export function displayPath(path: string, home: string | null): string {
  if (home === null || home === '' || !path.startsWith(home)) {
    return path
  }
  const rest = path.slice(home.length)
  if (rest === '') {
    return '~'
  }
  return rest.startsWith('/') || rest.startsWith('\\') ? `~${rest}` : path
}
