import { expect, test } from 'claude-code/testing'

import { fillColor, paintSgr, span } from './palette.ts'

test('the fill color changes at 60 and at 85', () => {
  expect(fillColor(60)).toBe('green')
  expect(fillColor(60.5)).toBe('amber')
  expect(fillColor(84.9)).toBe('amber')
  expect(fillColor(85)).toBe('red')
})

test('a span holds no control character and no unsafe link', () => {
  expect(span('a\u{1b}[2J\nb\u{9b}c').text).toBe('a[2Jbc')
  expect(span('a\u{202e}b').text).toBe('ab')
  expect(span('a\u{200f}b').text).toBe('ab')
  expect(span('a\u{200d}b').text).toBe('a\u{200d}b')
  expect(span('x', 'blue', false, 'https://e.com/a\u{7}b').href).toBeNull()
  expect(span('x', 'blue', false, 'https://e.com/a\u{200f}b').href).toBeNull()
  expect(span('x', 'blue', false, 'https://e.com/a b').href).toBeNull()
  expect(span('x', 'blue', false, 'javascript:x').href).toBeNull()
  expect(span('x', 'blue', false, 'https://e.com/a').href).toBe('https://e.com/a')
})

test('an address above 2048 characters is no link', () => {
  const longest = `https://e.com/${'a'.repeat(2034)}`
  const tooLong = `https://e.com/${'a'.repeat(2035)}`

  expect(span('x', 'blue', false, longest).href).toBe(longest)
  expect(span('x', 'blue', false, tooLong).href).toBeNull()
})

test('the painter writes no escape without color', () => {
  expect(paintSgr([span('hi', 'red', true)], false)).toBe('hi')
  expect(paintSgr([span('hi', 'red', true)], true)).toBe('\u{1b}[1m\u{1b}[38;2;247;118;142mhi\u{1b}[0m')
})
