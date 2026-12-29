import { describe, it, expect } from 'vitest'
import {
  WORLD_SYMBOLS, yahooChartUrl, parseWorldQuote, unconfirmedWorldMoves, withoutUnconfirmedMoves, checkUnconfirmedMoves,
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

  it('escapes the symbol', () => {
    expect(yahooChartUrl(WORLD_SYMBOLS.WTI)).toContain('/CL%3DF?')
  })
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
