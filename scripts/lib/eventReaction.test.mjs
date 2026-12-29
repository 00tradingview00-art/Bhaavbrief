import { describe, it, expect } from 'vitest'
import { completedCandles, reactionMove, recordExpiries, spansExpiry } from './eventReaction.mjs'

// Real MCX natural gas closes from Kite's joined series.
const OCT = [{ date: '2026-10-26', close: 248.4 }, { date: '2026-10-27', close: 256.7 }, { date: '2026-10-28', close: 293.1 }]
const DEC = [{ date: '2026-12-24', close: 319.7 }, { date: '2026-12-28', close: 278.9 }, { date: '2026-12-29', close: 260 }]
const on = (d) => new Date(`${d}T14:30:00Z`)

describe('reactionMove', () => {
  it('leaves out the first session after an expiry', () => {
    expect(reactionMove(OCT, on('2026-10-28'))).toBeCloseTo(14.18, 2)
    expect(reactionMove(OCT, on('2026-10-28'), ['2026-10-27'])).toBeNull()
    expect(reactionMove(DEC, on('2026-12-29'), ['2026-12-28'])).toBeNull()
  })

  it("keeps the expiring contract's own last-day move", () => {
    expect(reactionMove(DEC, on('2026-12-25'), ['2026-12-28'])).toBeCloseTo(12.76, 2)
  })

  it('returns null before the first candle and after the last', () => {
    expect(reactionMove(OCT, on('2026-10-20'))).toBeNull()
    expect(reactionMove(OCT, on('2026-10-30'))).toBeNull()
  })
})

it('spansExpiry compares dates only between the two closes', () => {
  expect(spansExpiry('2026-10-26', '2026-10-27', ['2026-10-27'])).toBe(false)
  expect(spansExpiry('2026-10-27', '2026-10-28', ['2026-10-27'])).toBe(true)
})

it("completedCandles drops today's unfinished candle", () => {
  expect(completedCandles(DEC, '2026-12-29').map((c) => c.date)).toEqual(['2026-12-24', '2026-12-28'])
})

it('recordExpiries adds a new front contract once', () => {
  const next = recordExpiries({ natgas: ['2026-12-28'], gold: ['2026-12-04'] }, { natgas: { expiry: '2027-01-25' } })
  expect(next).toEqual({ natgas: ['2026-12-28', '2027-01-25'], gold: ['2026-12-04'] })
  expect(recordExpiries(next, { natgas: { expiry: '2027-01-25' } })).toEqual(next)
})
