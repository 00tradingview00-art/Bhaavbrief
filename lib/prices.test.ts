import { describe, test, expect, vi, afterEach } from 'vitest'
import fs from 'fs'
import type { KiteQuote, InstrumentInfo } from './kite'
import { deriveFromYahoo, buildMCXData, buildForexData, resolveTickerUsdinr, readWorldQuote } from './prices'

afterEach(() => {
  vi.restoreAllMocks()
})

function makeQuote(overrides: Partial<KiteQuote> = {}): KiteQuote {
  return {
    instrument_token: 1,
    timestamp:         '2026-07-17T09:30:00',
    last_price:        88200,
    last_quantity:     0,
    average_price:     88100,
    net_change:        500,
    volume:            1200,
    buy_quantity:      0,
    sell_quantity:     0,
    oi:                4500,
    oi_day_high:       0,
    oi_day_low:        0,
    ohlc:              { open: 87800, high: 88300, low: 87700, close: 87700 },
    change:            0.57,
    ...overrides,
  }
}

const goldInfo: InstrumentInfo = { token: 1, symbol: 'GOLD', expiry: '2026-08-05' }

describe('buildMCXData', () => {
  test('maps a live quote directly — mcx is the Kite LTP, not a derived value', () => {
    const q = makeQuote()
    const d = buildMCXData(q, 0, 0, goldInfo)
    expect(d.mcx).toBe(88200)
    expect(d.mcxPrevClose).toBe(87700)
    expect(d.mcxChangePct).toBeCloseTo(((88200 - 87700) / 87700) * 100, 5)
    expect(d.mcxChange).toBe(500)
    expect(d.mcxVolume).toBe(1200)
    expect(d.mcxOI).toBe(4500)
    expect(d.mcxSymbol).toBe('GOLD')
    expect(d.mcxExpiry).toBe('2026-08-05')
    expect(d.mcxStale).toBe(false)
  })

  test('marks a carried-forward price as stale when there is no live quote', () => {
    const d = buildMCXData(null, 146650, 0.4, goldInfo)
    expect(d.mcx).toBe(146650)
    expect(d.mcxStale).toBe(true)
  })

  test('falls back to the cached price when Kite has no quote (null)', () => {
    const d = buildMCXData(null, 87500, 0.32, goldInfo)
    expect(d.mcx).toBe(87500)
    expect(d.mcxChangePct).toBe(0.32)
    expect(d.mcxChange).toBe(0)
    expect(d.mcxVolume).toBe(0)
    expect(d.mcxOI).toBe(0)
  })

  test('falls back to 0 when Kite is down and no cache exists — never fabricates a price', () => {
    const d = buildMCXData(null, 0, 0, goldInfo)
    expect(d.mcx).toBe(0)
    expect(d.mcxChangePct).toBe(0)
  })

  test('a quote with a non-positive last_price is treated as not live, using its own prev close over the fallback', () => {
    const q = makeQuote({ last_price: 0, ohlc: { open: 0, high: 0, low: 0, close: 87700 } })
    const d = buildMCXData(q, 12345, 0, goldInfo)
    expect(d.mcx).toBe(87700) // own ohlc.close wins over the unrelated fallback price
    expect(d.mcxVolume).toBe(0) // still not "live" — OHLC/volume/OI stay zeroed
  })

  test('mcxChange is LTP − prev close, not Kite net_change (which comes back 0 for MCX futures)', () => {
    const q = makeQuote({ last_price: 149738, net_change: 0, ohlc: { open: 0, high: 0, low: 0, close: 153277 } })
    expect(buildMCXData(q, 0, 0, goldInfo).mcxChange).toBe(-3539)
  })

  test('mcxChange stays 0 (hidden) when the prev close is missing', () => {
    const q = makeQuote({ ohlc: { open: 0, high: 0, low: 0, close: 0 } })
    expect(buildMCXData(q, 0, 0, goldInfo).mcxChange).toBe(0)
  })
})

describe('buildForexData', () => {
  const usdinrInfo: InstrumentInfo = { token: 2, symbol: 'USDINR', expiry: '' }

  test('maps a live quote directly', () => {
    const q = makeQuote({ last_price: 87.42, ohlc: { open: 87.1, high: 87.5, low: 87.0, close: 87.1 }, volume: 0 })
    const d = buildForexData(q, usdinrInfo)
    expect(d.ltp).toBe(87.42)
    expect(d.prevClose).toBe(87.1)
    expect(d.symbol).toBe('USDINR')
  })

  test('zeroes everything except symbol/expiry when there is no live quote', () => {
    const d = buildForexData(null, usdinrInfo)
    expect(d.ltp).toBe(0)
    expect(d.changePct).toBe(0)
    expect(d.prevClose).toBe(0)
    expect(d.symbol).toBe('USDINR')
  })
})

describe('deriveFromYahoo', () => {
  const yahoo = {
    'USDINR=X': { regularMarketPrice: 87.5, regularMarketChangePercent: 0.12 },
    'GC=F':     { regularMarketPrice: 2450, regularMarketChangePercent: 0.41 },
    'SI=F':     { regularMarketPrice: 29,   regularMarketChangePercent: 0.69 },
    'CL=F':     { regularMarketPrice: 78,   regularMarketChangePercent: 0.65 },
    'BZ=F':     { regularMarketPrice: 82,   regularMarketChangePercent: 0.61 },
    'HG=F':     { regularMarketPrice: 4.1,  regularMarketChangePercent: 0.2  },
    'NG=F':     { regularMarketPrice: 2.8,  regularMarketChangePercent: 1.82 },
  }

  test('derives comex/wti/brent/copper/henryHub straight from the Yahoo map', () => {
    const d = deriveFromYahoo(yahoo)
    expect(d.comexGold).toBe(2450)
    expect(d.comexSilver).toBe(29)
    expect(d.wti).toBe(78)
    expect(d.brent).toBe(82)
    expect(d.comexCopper).toBe(4.1)
    expect(d.henryHub).toBe(2.8)
    expect(d.goldPct).toBe(0.41)
    expect(d.crudePct).toBe(0.65)
  })

  test('missing Yahoo keys default to 0 instead of throwing', () => {
    const d = deriveFromYahoo({})
    expect(d.comexGold).toBe(0)
    expect(d.wti).toBe(0)
  })
})

describe('resolveTickerUsdinr', () => {
  const kite = { ltp: 96.24, changePct: 0.05, change: 0.05, open: 96.2, high: 96.3, low: 96.1, prevClose: 96.19, volume: 1, symbol: 'USDINR26OCTFUT', expiry: '2026-10-28' }
  const yahoo = { regularMarketPrice: 96.1, regularMarketChangePercent: -0.1 }

  test('prefers the live Kite rate, with its own % change (not a day-old ECB fixing)', () => {
    expect(resolveTickerUsdinr(kite, yahoo, 95.98)).toEqual({ usdinr: 96.24, usdinrChangePct: 0.05 })
  })

  test('falls back to Yahoo, price and % change together, when Kite has no live quote', () => {
    expect(resolveTickerUsdinr({ ...kite, ltp: 0 }, yahoo, 95.98)).toEqual({ usdinr: 96.1, usdinrChangePct: -0.1 })
  })

  test('uses the ECB rate only as a last resort', () => {
    expect(resolveTickerUsdinr(null, undefined, 95.98).usdinr).toBe(95.98)
  })

  test('rejects values outside the plausible ₹82–₹110 range at every level', () => {
    expect(resolveTickerUsdinr({ ...kite, ltp: 5 }, { regularMarketPrice: 200, regularMarketChangePercent: 0 }, 0)).toEqual({ usdinr: 0, usdinrChangePct: 0 })
  })
})

describe('readWorldQuote', () => {
  const at = (iso: string) => Date.parse(iso) / 1000
  const move = 5.605

  test('US shut, no move from Yahoo (its real reply on Sat 2 January 2027): price alone, not 0', () => {
    const meta = { regularMarketPrice: 42.54, chartPreviousClose: 41.553, shortName: 'Silver Mar 27', regularMarketTime: at('2026-12-31T21:59:58Z') }
    expect(readWorldQuote('COMEX_SILVER', meta, new Date('2027-01-02T05:10:00Z')))
      .toEqual({ regularMarketPrice: 42.54, regularMarketChangePercent: null })
  })

  test('US holiday while MCX trades: 31 December\'s move is not set beside 1 January\'s MCX move', () => {
    const meta = { regularMarketPrice: 80.64, regularMarketChangePercent: move, regularMarketTime: at('2026-12-31T21:59:58Z') }
    expect(readWorldQuote('WTI', meta, new Date('2027-01-01T12:00:00Z')))
      .toEqual({ regularMarketPrice: 80.64, regularMarketChangePercent: null })
  })

  test('the weekend after that holiday: still not shown beside Friday 1 January\'s MCX move', () => {
    const meta = { regularMarketPrice: 80.64, regularMarketChangePercent: move, regularMarketTime: at('2026-12-31T21:59:58Z') }
    expect(readWorldQuote('WTI', meta, new Date('2027-01-02T05:10:00Z'))?.regularMarketChangePercent).toBeNull()
    expect(readWorldQuote('WTI', meta, new Date('2027-01-03T12:00:00Z'))?.regularMarketChangePercent).toBeNull()
  })

  test.each([
    ['trading hours',                '2027-01-05T12:00:00Z', '2027-01-05T11:58:00Z'],
    ['the daily US break at 4 AM',   '2027-01-05T22:30:00Z', '2027-01-05T21:59:58Z'],
    ['a normal Saturday',            '2027-01-09T05:00:00Z', '2027-01-08T21:59:58Z'],
    ['a normal Sunday',              '2027-01-10T12:00:00Z', '2027-01-08T21:59:58Z'],
    ['Monday before MCX opens',      '2027-01-11T02:00:00Z', '2027-01-11T01:58:00Z'],
  ])('keeps Yahoo\'s own move: %s', (_, now, traded) => {
    const meta = { regularMarketPrice: 80.64, regularMarketChangePercent: move, regularMarketTime: at(traded) }
    expect(readWorldQuote('WTI', meta, new Date(now))).toEqual({ regularMarketPrice: 80.64, regularMarketChangePercent: move })
  })

  test('no price, or a rupee quote without a move, is left to the backup sources', () => {
    const now = new Date('2027-01-02T05:10:00Z')
    expect(readWorldQuote('WTI', null, now)).toBeNull()
    expect(readWorldQuote('WTI', { regularMarketPrice: 0 }, now)).toBeNull()
    expect(readWorldQuote('USDINR', { regularMarketPrice: 93.8 }, now)).toBeNull()
  })

  test('deriveFromYahoo passes an unknown move on as null', () => {
    const d = deriveFromYahoo({ 'SI=F': { regularMarketPrice: 42.54, regularMarketChangePercent: null } })
    expect(d.comexSilver).toBe(42.54)
    expect(d.silverPct).toBeNull()
  })
})
