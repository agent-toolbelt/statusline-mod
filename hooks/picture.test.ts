import { expect, test } from 'claude-code/testing'

import { DEFAULT_LAYOUT } from './layout.ts'
import { buildPicture, pictureRows } from './picture.ts'

// The first two rows of the first line. Each character of the first line takes one cell.
function firstRows(width: number): (string | undefined)[] {
  const rows = pictureRows(buildPicture(DEFAULT_LAYOUT, 160, false), { chip: null, line: 0 }, width)

  return rows.slice(0, 2).map(row => row?.runs.map(run => run.text).join(''))
}

test('a row breaks between two chips', () => {
  expect(firstRows(52)).toEqual([
    'Line 1 ⌸ 412K/1M (41%) │ cache:97% │ cache_age:3m12s',
    'Fable 5.2 │ high │ session:2h10m',
  ])
  expect(firstRows(51)).toEqual([
    'Line 1 ⌸ 412K/1M (41%) │ cache:97%',
    'cache_age:3m12s │ Fable 5.2 │ high │ session:2h10m',
  ])
})
