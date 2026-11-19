export type Color = 'amber' | 'blue' | 'comment' | 'cyan' | 'green' | 'magenta' | 'red' | 'white'

export const HEX: Readonly<Record<Color, string>> = {
  amber: '#e0af68',
  blue: '#7aa2f7',
  comment: '#565f89',
  cyan: '#7dcfff',
  green: '#9ece6a',
  magenta: '#bb9af7',
  red: '#f7768e',
  white: '#ffffff',
}

export type Span = { color: Color | null; href: string | null; isBold: boolean; text: string }
export type Chip = { name: string; spans: readonly Span[] }

const LINK_LIMIT = 2048

// A control character in a text child makes the engine refuse the band's whole tree, and in an agent row's body it
// reaches the terminal as an escape. A mark that sets the direction of a text runs on over the chips after it once a
// cut takes its closing mark, and a line or paragraph separator makes a row taller. The marks are named one by one,
// because the format category as a whole holds the joiner of a joined emoji too.
export function sanitize(text: string): string {
  return text.replace(/[\p{Cc}\u{2028}\u{2029}\u{202a}-\u{202e}\u{2066}-\u{2069}]/gu, '')
}

function safeHref(href: string): string | null {
  if (!href.startsWith('https://') || /[\p{Cc}\s]/u.test(href)) {
    return null
  }
  try {
    // The engine counts a link's address once it is percent-encoded.
    return encodeURI(href).length > LINK_LIMIT ? null : href
  } catch {
    // encodeURI throws on a lone surrogate.
    return null
  }
}

export function span(text: string, color?: Color, isBold?: boolean, href?: string): Span {
  return {
    color: color ?? null,
    href: href === undefined ? null : safeHref(href),
    isBold: isBold ?? false,
    text: sanitize(text),
  }
}

export const SEPARATOR: Span = span(' │ ', 'comment')

export function joinChips(chips: readonly Chip[]): Span[] {
  return chips.flatMap((chip, at) => (at === 0 ? chip.spans : [SEPARATOR, ...chip.spans]))
}

export function fillColor(percent: number): Color {
  return percent <= 60 ? 'green' : percent < 85 ? 'amber' : 'red'
}

const ESCAPES = Object.fromEntries(Object.entries(HEX).map(([name, hex]) => {
  const rgb = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)).join(';')

  return [name, `\u{1b}[38;2;${rgb}m`]
})) as Readonly<Record<Color, string>>

function paint(part: Span, hasColor: boolean): string {
  if (!hasColor || part.color === null || part.text === '') {
    return part.text
  }
  return `${part.isBold ? '\u{1b}[1m' : ''}${ESCAPES[part.color]}${part.text}\u{1b}[0m`
}

export function paintSgr(spans: readonly Span[], hasColor: boolean): string {
  return spans.map(part => paint(part, hasColor)).join('')
}
