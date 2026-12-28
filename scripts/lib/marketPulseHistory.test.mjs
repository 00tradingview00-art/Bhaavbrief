import { describe, expect, test } from 'vitest'
import fs from 'node:fs'
import { addReading, formatHistory, hadSession } from './marketPulseHistory.mjs'

const day = (date, ivix) => ({ date, ivix })

describe('addReading', () => {
  test('adds a day in date order and rounds to two decimals', () => {
    expect(addReading([day('2026-12-18', 41.81)], { date: '2026-12-17', ivix: '45.80800000000001', volPremium: '6.6' }))
      .toEqual([{ date: '2026-12-17', ivix: 45.81, volPremium: 6.6 }, day('2026-12-18', 41.81)])
  })
  test('a second run for the same day replaces it', () => {
    expect(addReading([day('2026-12-18', 41.81)], { date: '2026-12-18', ivix: '42' })).toEqual([day('2026-12-18', 42)])
  })
  test('accepts a half-holiday, when one session still trades', () => {
    expect(addReading([], { date: '2027-01-01', ivix: '40' })).toEqual([day('2027-01-01', 40)])
  })
  test.each([
    [{ date: '2026-12-26', ivix: '40' }, /not a trading day/], // Saturday
    [{ date: '2026-12-25', ivix: '40' }, /not a trading day/], // Christmas
    [{ date: '2026-02-31', ivix: '40' }, /Bad date/],
    [{ date: '', ivix: '40' }, /Bad date/],
    [{ date: '2026-12-18', ivix: '' }, /Bad iVIX/],
    [{ date: '2026-12-18', ivix: 'NaN' }, /Bad iVIX/],
    [{ date: '2026-12-18', ivix: '0' }, /Bad iVIX/],
    [{ date: '2026-12-18', ivix: '40', volPremium: 'x' }, /Bad vol premium/],
  ])('refuses %o', (reading, message) => {
    expect(() => addReading([], reading)).toThrow(message)
  })
})

test('the committed file is in order, on trading days only, and in the format the job writes', () => {
  const text = fs.readFileSync(new URL('../../data/market-pulse-history.json', import.meta.url), 'utf8')
  const history = JSON.parse(text)
  const dates = history.map(e => e.date)
  expect(dates).toEqual([...new Set(dates)].sort())
  expect(dates.filter(d => !hadSession(d))).toEqual([])
  expect(formatHistory(history)).toBe(text)
})
