import { describe, it, expect } from 'vitest'
import {
  WORLD_SYMBOLS, yahooChartUrl, parseWorldQuote, isWorldPriceCurrent, unconfirmedWorldMoves, withoutUnconfirmedMoves, checkUnconfirmedMoves,
} from './worldQuotes.mjs'

describe('parseWorldQuote', () => {
  it("uses the contract's own move, not the close before the chart range", () => {
    // Yahoo's reply for Brent on 29 Dec 2026: chartPreviousClose would have given -1.7%.
    const q = parseWorldQuote({ regularMarketPrice: 88.58, regularMarketChangePercent: 0.671, chartPreviousClose: 90.15, shortName: 'Brent Crude Oil' })
    expect(q.changePct).toBe(0.671)
    expect(q.prevClose).toBeCloseTo(87.99, 2)
  })

  it('names the contract month', () => {
    expect(parseWorldQuote({ regularMarketPrice: 2.749, regularMarketChangePercent: -0.794, shortName: 'Natural Gas Feb 27' }).contract).toBe('Natural Gas Feb 27')
  })

  it('returns nothing rather than a 0% move when the move is missing', () => {
    expect(parseWorldQuote({ regularMarketPrice: 80, chartPreviousClose: 79 })).toBeNull()
    expect(parseWorldQuote({ regularMarketChangePercent: 1 })).toBeNull()
    expect(parseWorldQuote(undefined)).toBeNull()
  })

  it('keeps the time the price last moved', () => {
    const q = { regularMarketPrice: 81.27, regularMarketChangePercent: 6.43 }
    expect(parseWorldQuote({ ...q, regularMarketTime: 1798729498 }).time).toBe('2026-12-31T15:04:58.000Z')
    expect(parseWorldQuote(q).time).toBeNull()
  })

  it('escapes the symbol', () => {
    expect(yahooChartUrl(WORLD_SYMBOLS.WTI)).toContain('/CL%3DF?')
  })
})

describe('isWorldPriceCurrent', () => {
  const at = new Date('2026-12-31T15:49:49Z')
  it.each([
    ['2026-12-31T15:39:58Z', true],
    ['2026-12-31T15:19:49Z', true],  // exactly 30 minutes
    ['2026-12-31T15:19:48Z', false],
    ['2026-12-31T15:04:58Z', false], // what Yahoo gave the trial brief that night
    ['2026-12-31T16:30:00Z', false], // a time still to come
    ['not a time', false], [null, false], [undefined, false],
  ])('%s -> %s', (time, current) => expect(isWorldPriceCurrent(time, at)).toBe(current))
})

describe('cross-check with MCX', () => {
  // The figures the site saved on 23 Dec 2026, when Yahoo changed gas contract.
  const dec23 = {
    HENRY_HUB: { price: 3.16, prevClose: 3.58, changePct: -11.7 }, MCX_NATGAS: { price: 327, changePct: -1.5 },
    WTI: { price: 80, prevClose: 79, changePct: 1.2 }, MCX_CRUDE: { price: 7500, changePct: 0.9 },
  }

  it('catches the false Henry Hub fall and leaves crude alone', () => {
    expect(unconfirmedWorldMoves(dec23).map((x) => x.key)).toEqual(['HENRY_HUB'])
  })

  it('does not judge a carried-forward price', () => {
    expect(unconfirmedWorldMoves({ ...dec23, MCX_NATGAS: { changePct: -1.5, stale: true } })).toEqual([])
  })

  it('gives the writer the price but not the move', () => {
    const marked = { ...dec23, HENRY_HUB: { ...dec23.HENRY_HUB, moveUnconfirmed: true } }
    const given = withoutUnconfirmedMoves(marked)
    expect(given.HENRY_HUB).toEqual({ price: 3.16, moveUnconfirmed: true })
    expect(given.WTI).toEqual(dec23.WTI)
  })

  it('blocks a brief that prints the unconfirmed move, and only that', () => {
    const marked = { HENRY_HUB: { changePct: -11.7012, moveUnconfirmed: true }, WTI: { changePct: 1.2 } }
    expect(checkUnconfirmedMoves('Henry Hub dropped **-11.70%** overnight', marked)).toHaveLength(1)
    expect(checkUnconfirmedMoves('WTI rose 1.20%', marked)).toEqual([])
    expect(checkUnconfirmedMoves('Henry Hub dropped 11.70%', { HENRY_HUB: { changePct: -11.7012 } })).toEqual([])
  })
})
