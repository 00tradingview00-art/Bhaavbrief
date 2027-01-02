import { describe, it, expect } from 'vitest'
import {
  WORLD_SYMBOLS, yahooChartUrl, parseWorldQuote, unconfirmedWorldMoves, withoutUnconfirmedMoves, checkUnconfirmedMoves,
  lastUsClose, worldQuoteWhenShut, markIfShut,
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

describe('when US futures are shut', () => {
  const closedAt = iso => lastUsClose(new Date(iso))?.toISOString() ?? null

  it.each([
    ['a normal Indian morning', '2026-12-30T04:00:00Z', null],
    ['1 January, 9:30 AM IST', '2027-01-01T04:00:00Z', '2026-12-31T22:00:00.000Z'],
    ['1 January, 3 AM IST, still trading', '2026-12-31T21:30:00Z', null],
    ['the weekend after it', '2027-01-03T12:00:00Z', '2026-12-31T22:00:00.000Z'],
    ['Sunday evening in New York, open again', '2027-01-03T23:30:00Z', null],
    ['the daily hour off', '2026-12-30T22:30:00Z', '2026-12-30T22:00:00.000Z'],
    ['a summer weekend, on daylight time', '2026-07-11T12:00:00Z', '2026-07-10T21:00:00.000Z'],
    ['Thanksgiving, when they open', '2026-11-26T04:00:00Z', null],
    ['Friday 24 December 2027, Christmas moved from Saturday', '2027-12-24T04:00:00Z', '2027-12-23T22:00:00.000Z'],
    ['Monday 2 January 2023, New Year moved from Sunday', '2023-01-02T04:00:00Z', '2022-12-30T22:00:00.000Z'],
  ])('%s', (_, at, close) => expect(closedAt(at)).toBe(close))

  // Yahoo's replies at 10:30 AM IST on 1 January 2027, and what we had saved at 3:00 AM.
  const savedAt = '2026-12-31T21:30:25.263Z'
  const now = new Date('2027-01-01T05:00:00Z')
  const gold = { regularMarketTime: 1798754395, regularMarketPrice: 3588.9, shortName: 'Gold Feb 27', chartPreviousClose: 3533.6 }
  const savedGold = { price: 3584.8, prevClose: 3533.6, changePct: 1.449, contract: 'Gold Feb 27' }

  it('keeps the last price with the move of the day it is from', () => {
    const q = worldQuoteWhenShut(gold, savedGold, savedAt, now)
    expect(q).toMatchObject({ price: 3588.9, prevClose: 3533.6, contract: 'Gold Feb 27', marketShut: true })
    expect(q.changePct).toBeCloseTo(1.565, 3)
    expect(q.moveUnconfirmed).toBeUndefined()
  })

  it("does not use Yahoo's other close where it is wrong", () => {
    const silver = { regularMarketTime: 1798754398, regularMarketPrice: 42.54, shortName: 'Silver Mar 27', chartPreviousClose: 40.274 }
    const q = worldQuoteWhenShut(silver, { price: 42.48, prevClose: 40.57, contract: 'Silver Mar 27' }, savedAt, now)
    expect(q.prevClose).toBe(40.57)
    expect(q.changePct).toBeCloseTo(4.856, 2)
  })

  it('gives the price without a move when two decimals are too coarse for one', () => {
    const copper = { regularMarketTime: 1798754399, regularMarketPrice: 6.026, shortName: 'Copper Mar 27', chartPreviousClose: 5.4325 }
    expect(worldQuoteWhenShut(copper, { price: 6.02, prevClose: 5.48, contract: 'Copper Mar 27' }, savedAt, now).moveUnconfirmed).toBe(true)
    const gas = { regularMarketTime: 1798754379, regularMarketPrice: 2.697, shortName: 'Natural Gas Feb 27', chartPreviousClose: 2.748 }
    const q = worldQuoteWhenShut(gas, { price: 2.7, prevClose: 2.75, contract: 'Natural Gas Feb 27' }, savedAt, now)
    expect(q.changePct).toBeCloseTo(-1.856, 3)
    expect(q.moveUnconfirmed).toBeUndefined()
  })

  it('keeps an unconfirmed move unconfirmed', () => {
    expect(worldQuoteWhenShut(gold, { ...savedGold, moveUnconfirmed: true }, savedAt, now).moveUnconfirmed).toBe(true)
  })

  it('works again later the same day from what the first run saved', () => {
    const first = worldQuoteWhenShut(gold, savedGold, savedAt, now)
    expect(worldQuoteWhenShut(gold, first, now.toISOString(), new Date('2027-01-01T20:30:00Z'))).toEqual(first)
  })

  it.each([
    ['the market is open', gold, savedGold, savedAt, new Date('2027-01-04T04:00:00Z')],
    ['the price stopped hours before the close', { ...gold, regularMarketTime: 1798729498 }, savedGold, savedAt, now],
    ['the saved price is for another month', gold, { ...savedGold, contract: 'Gold Apr 27' }, savedAt, now],
    ['the saved price has no month', gold, { price: 1, prevClose: 1 }, savedAt, now],
    ['the saved price is from the day before', gold, savedGold, '2026-12-31T01:30:00Z', now],
    ['the saved price was itself carried forward', gold, { ...savedGold, stale: true }, savedAt, now],
    ['nothing was saved', gold, undefined, undefined, now],
    ['Yahoo gives no price', { ...gold, regularMarketPrice: undefined }, savedGold, savedAt, now],
    ['Yahoo gives no time', { ...gold, regularMarketTime: undefined }, savedGold, savedAt, now],
  ])('gives nothing when %s', (_, meta, saved, at, when) => {
    expect(worldQuoteWhenShut(meta, saved, at, when)).toBeNull()
  })

  describe('when Yahoo sends a move anyway', () => {
    const at = iso => Date.parse(iso) / 1000
    it.each([
      ['1 January session, read at 3:16 AM', '2027-01-01', '2027-01-01T21:46:00Z', '2026-12-31T21:59:58Z', true],
      ['1 January, the morning brief', '2027-01-01', '2027-01-01T04:00:00Z', '2026-12-31T21:59:58Z', true],
      ['a normal night, in the daily hour off', '2026-12-30', '2026-12-30T22:15:00Z', '2026-12-30T21:59:58Z', false],
      ['Friday session, read early on Saturday', '2026-12-18', '2026-12-18T23:30:00Z', '2026-12-18T21:59:58Z', false],
      ['a normal morning', '2026-12-30', '2026-12-30T04:00:00Z', '2026-12-30T03:59:00Z', false],
      ['a trade long after the close, so it was open', '2027-01-01', '2027-01-01T21:46:00Z', '2027-01-01T20:00:00Z', false],
      ['no MCX session', null, '2027-01-03T12:00:00Z', '2026-12-31T21:59:58Z', false],
    ])('%s', (_, session, now, traded, shut) => {
      const meta = { regularMarketPrice: 80.64, regularMarketChangePercent: 5.605, regularMarketTime: at(traded) }
      const quote = markIfShut(parseWorldQuote(meta), meta, session, new Date(now))
      expect(quote.marketShut ?? false).toBe(shut)
      expect(quote.changePct).toBe(5.605)
    })

    it('leaves a missing quote missing', () => {
      expect(markIfShut(null, {}, '2027-01-01', new Date('2027-01-01T21:46:00Z'))).toBeNull()
    })
  })

  it("is not compared with MCX's move of another day", () => {
    const i = { WTI: { changePct: 5.61, marketShut: true }, MCX_CRUDE: { changePct: 0.4 } }
    expect(unconfirmedWorldMoves(i)).toEqual([])
    expect(unconfirmedWorldMoves({ ...i, WTI: { changePct: 5.61 } })).toHaveLength(1)
  })
})
