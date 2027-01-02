import { describe, test, expect } from 'vitest'
import { quoteCloseMayBeReplaced, closeBefore } from './previousClose.mjs'

const candle = (date, close) => [`${date}T00:00:00+0530`, close, close, close, close, 1000]
// MCX crude, as Kite's history gives it.
const CRUDE = [candle('2026-12-29', 7433), candle('2026-12-30', 7225), candle('2026-12-31', 7574)]

describe('when the quote can be trusted', () => {
  test.each([
    ['9:30 AM', '2026-12-31T04:00:00Z', false],
    ['11:50 PM, before the close', '2026-12-31T18:20:00Z', false],
    ['11:55 PM, the close', '2026-12-31T18:25:00Z', true],
    ['midnight', '2026-12-31T18:30:00Z', true],
    ['2:59 AM', '2026-12-31T21:29:00Z', true],
  ])('at %s', (_, at, replaced) => {
    expect(quoteCloseMayBeReplaced('2026-12-31', new Date(at))).toBe(replaced)
  })

  test('New Year\'s Day closes at 5 PM, so a 9 PM run uses the history', () => {
    expect(quoteCloseMayBeReplaced('2027-01-01', new Date('2027-01-01T11:29:00Z'))).toBe(false) // 4:59 PM
    expect(quoteCloseMayBeReplaced('2027-01-01', new Date('2027-01-01T15:30:00Z'))).toBe(true) // 9 PM
  })

  test('a day that reopens at 5 PM is not over at noon', () => {
    expect(quoteCloseMayBeReplaced('2027-03-10', new Date('2027-03-10T06:30:00Z'))).toBe(false)
  })

  test('in US summer time the session ends at 11:30 PM', () => {
    expect(quoteCloseMayBeReplaced('2027-06-15', new Date('2027-06-15T17:55:00Z'))).toBe(false) // 11:25 PM
    expect(quoteCloseMayBeReplaced('2027-06-15', new Date('2027-06-15T18:05:00Z'))).toBe(true) // 11:35 PM
  })

  test('Friday night, read on Saturday', () => {
    expect(quoteCloseMayBeReplaced('2026-12-18', new Date('2026-12-18T20:00:00Z'))).toBe(true)
  })

  test('no session to report', () => {
    expect(quoteCloseMayBeReplaced(null, new Date('2026-12-20T06:00:00Z'))).toBe(false)
  })
})

describe('the close before a session', () => {
  test('1 January 2027: crude rose from 7,225, not from its own close of 7,574', () => {
    expect(closeBefore(CRUDE, '2026-12-31', 7592)).toBe(7225)
  })

  test('across a weekend and a holiday it is the last day that traded', () => {
    const gas = [candle('2026-12-23', 320), candle('2026-12-24', 319.7), candle('2026-12-28', 278.9)]
    expect(closeBefore(gas, '2026-12-28', 279)).toBe(319.7)
  })

  test('a later day in the history changes nothing', () => {
    expect(closeBefore([...CRUDE, candle('2027-01-01', 7617)], '2026-12-31', 7592)).toBe(7225)
  })

  test.each([
    ['no history', null, 7592],
    ['an empty history', [], 7592],
    ['a history that stops before the day reported', CRUDE.slice(0, 2), 7592],
    ['a history that starts on the day reported', CRUDE.slice(2), 7592],
    ['another contract\'s prices', CRUDE, 8100],
    ['a previous close of zero', [candle('2026-12-30', 0), CRUDE[2]], 7592],
  ])('is not guessed from %s', (_, candles, price) => {
    expect(closeBefore(candles, '2026-12-31', price)).toBeNull()
  })
})
