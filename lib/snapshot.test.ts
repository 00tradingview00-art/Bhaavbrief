import { describe, test, expect, vi, afterEach } from 'vitest'
import fs from 'fs'
import { loadSnapshot, snapshotAgeMinutes, isMCXOpenNow, snapshotToPriceData, type Snapshot } from './snapshot'
import * as redisModule from './redis'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function makeInstrument(price: number, prevClose: number, changePct: number, stale = false) {
  return { price, prevClose, changePct, unit: 'INR', stale }
}

function makeSnapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    generatedAt:    '2026-07-17T04:00:00.000Z',
    generatedAtIST: '2026-07-17 09:30 IST',
    source:         'kite',
    instruments: {
      MCX_GOLD:     makeInstrument(88200, 87700, 0.57),
      MCX_SILVER:   makeInstrument(102000, 101000, 0.99),
      MCX_CRUDE:    makeInstrument(6200, 6150, 0.81),
      MCX_COPPER:   makeInstrument(850, 845, 0.59),
      MCX_NATGAS:   makeInstrument(280, 275, 1.82),
      USDINR:       makeInstrument(87.5, 87.3, 0.23),
      COMEX_GOLD:   makeInstrument(2450, 2440, 0.41),
      COMEX_SILVER: makeInstrument(29, 28.8, 0.69),
      WTI:          makeInstrument(78, 77.5, 0.65),
      BRENT:        makeInstrument(82, 81.5, 0.61),
      HENRY_HUB:    makeInstrument(2.8, 2.75, 1.82),
      COMEX_COPPER: makeInstrument(4.5, 4.47, 0.67),
    },
    derived: {
      importParityGoldINR:   88300,
      mcxComexGoldSpreadPct: 0.23,
      goldSilverRatio:       84.6,
    },
    ...overrides,
  }
}

describe('snapshotAgeMinutes', () => {
  test('computes elapsed minutes between generatedAt and now', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-17T05:30:00.000Z')) // 90 min after generatedAt
    expect(snapshotAgeMinutes(makeSnapshot())).toBeCloseTo(90, 5)
  })
})

describe('isMCXOpenNow', () => {
  test('open on a normal weekday during trading hours', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-17T06:00:00.000Z')) // Friday, 11:30 IST
    expect(isMCXOpenNow()).toBe(true)
  })

  test('closed on a weekend', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-18T06:00:00.000Z')) // Saturday, 11:30 IST
    expect(isMCXOpenNow()).toBe(false)
  })

  test('closed outside trading-hours window on an otherwise valid trading day', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-17T00:00:00.000Z')) // Friday, 05:30 IST — before 9am open
    expect(isMCXOpenNow()).toBe(false)
  })

  test('regression: closed on a listed market holiday even though it is a weekday during trading hours', () => {
    // 2026-06-26 is a Friday and a listed MCX holiday (Muharram, data/market-holidays.json —
    // see lib/tradingCalendar.test.ts). isMCXOpenNow() previously checked weekday only and
    // ignored holidays entirely, which wrongly held the snapshot to the tight 120min
    // "market open" staleness threshold instead of the 720min "closed" threshold on every
    // market holiday.
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-26T06:30:00.000Z')) // 12:00 IST
    expect(isMCXOpenNow()).toBe(false)
  })
})

describe('isMCXOpenNow — winter session', () => {
  test('still open at 23:40 IST after US DST ends (MCX closes 23:55 until March)', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-02T18:10:00.000Z')) // Monday, 23:40 IST
    expect(isMCXOpenNow()).toBe(true)
  })
})

describe('loadSnapshot', () => {
  // No UPSTASH_REDIS_REST_URL/TOKEN set in the test env, so redisCommand()
  // throws "not configured" and loadSnapshot() falls through to the file
  // path on every one of these — exercising exactly the fallback behavior
  // real local/preview environments hit before Redis is ever written to.
  test('returns the parsed snapshot when the file exists and is valid JSON', async () => {
    const snap = makeSnapshot()
    vi.spyOn(fs, 'existsSync').mockReturnValue(true)
    vi.spyOn(fs, 'readFileSync').mockReturnValue(JSON.stringify(snap))
    expect(await loadSnapshot()).toEqual(snap)
  })

  test('returns null when the file does not exist', async () => {
    vi.spyOn(fs, 'existsSync').mockReturnValue(false)
    expect(await loadSnapshot()).toBeNull()
  })

  test('returns null instead of throwing on malformed JSON', async () => {
    vi.spyOn(fs, 'existsSync').mockReturnValue(true)
    vi.spyOn(fs, 'readFileSync').mockReturnValue('{not valid json')
    expect(await loadSnapshot()).toBeNull()
  })

  function mockCopies(redis: Snapshot, file: Snapshot) {
    vi.spyOn(redisModule, 'redisCommand').mockResolvedValue(JSON.stringify(redis))
    vi.spyOn(fs, 'existsSync').mockReturnValue(true)
    vi.spyOn(fs, 'readFileSync').mockReturnValue(JSON.stringify(file))
  }

  test('uses the Redis copy when it is newer than the file', async () => {
    const redis = makeSnapshot({ generatedAt: '2026-07-17T06:00:00.000Z' })
    mockCopies(redis, makeSnapshot())
    expect(await loadSnapshot()).toEqual(redis)
  })

  test('regression: uses the file when the Redis copy has stopped updating', async () => {
    const file = makeSnapshot({ generatedAt: '2026-12-28T04:01:00.000Z' })
    mockCopies(makeSnapshot({ generatedAt: '2026-12-21T10:58:00.000Z' }), file)
    expect(await loadSnapshot()).toEqual(file)
  })

  test('uses the Redis copy when the file is missing', async () => {
    const redis = makeSnapshot()
    vi.spyOn(redisModule, 'redisCommand').mockResolvedValue(JSON.stringify(redis))
    vi.spyOn(fs, 'existsSync').mockReturnValue(false)
    expect(await loadSnapshot()).toEqual(redis)
  })

  test('falls back to the file when the Redis read fails', async () => {
    const snap = makeSnapshot()
    vi.spyOn(redisModule, 'redisCommand').mockRejectedValue(new Error('Redis not configured'))
    vi.spyOn(fs, 'existsSync').mockReturnValue(true)
    vi.spyOn(fs, 'readFileSync').mockReturnValue(JSON.stringify(snap))
    expect(await loadSnapshot()).toEqual(snap)
  })
})

describe('snapshotToPriceData', () => {
  test('passes changePct through as-is — never recomputes it from price/prevClose', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-17T04:05:00.000Z')) // 5 min old, market open
    const data = snapshotToPriceData(makeSnapshot())
    expect(data.gold.mcxChangePct).toBe(0.57)
    expect(data.crude.mcxChangePct).toBe(0.81)
  })

  test('leaves out a world move from while the US was shut, or not confirmed, and keeps the price', () => {
    const snap = makeSnapshot()
    snap.instruments.WTI = { ...snap.instruments.WTI, price: 80.64, marketShut: true }
    snap.instruments.COMEX_SILVER = { ...snap.instruments.COMEX_SILVER, price: 42.54, moveUnconfirmed: true }
    const data = snapshotToPriceData(snap)
    expect([data.wti, data.crudePct, data.crude.wtiChangePct]).toEqual([80.64, null, null])
    expect([data.comexSilver, data.silverComexPct]).toEqual([42.54, null])
    expect(data.goldComexPct).toBe(0.41)
  })

  test('marks the snapshot stale past the 120-minute threshold while the market is open', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-17T06:01:00.000Z')) // 121 min old, Friday 11:31 IST
    const data = snapshotToPriceData(makeSnapshot())
    expect(data.marketOpen).toBe(true)
    expect(data.snapshotStale).toBe(true)
  })

  test('not stale within the 120-minute threshold while the market is open', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-17T05:59:00.000Z')) // 119 min old
    const data = snapshotToPriceData(makeSnapshot())
    expect(data.marketOpen).toBe(true)
    expect(data.snapshotStale).toBe(false)
  })

  test('uses the wider 720-minute threshold once the market is closed', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-18T09:00:00.000Z')) // Saturday, 300 min after generatedAt
    const data = snapshotToPriceData(makeSnapshot({ generatedAt: '2026-07-18T04:00:00.000Z' }))
    expect(data.marketOpen).toBe(false)
    expect(data.snapshotStale).toBe(false) // 300 min < 720 min closed-market threshold
  })

  test('reads comexCopper/copperComexPct from COMEX_COPPER instead of the old hardcoded 0', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-17T04:05:00.000Z'))
    const data = snapshotToPriceData(makeSnapshot())
    expect(data.comexCopper).toBe(4.5)
    expect(data.copperComexPct).toBe(0.67)
  })

  test('a missing COMEX_COPPER gives price 0 (hidden by pages) and an unknown move, not 0%', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-17T04:05:00.000Z'))
    const snap = makeSnapshot()
    delete (snap.instruments as Record<string, unknown>).COMEX_COPPER
    const data = snapshotToPriceData(snap)
    expect(data.comexCopper).toBe(0)
    expect(data.copperComexPct).toBeNull()
  })

  test('a missing MCX instrument key falls back to a zeroed row instead of throwing', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-17T04:05:00.000Z'))
    const snap = makeSnapshot()
    delete (snap.instruments as Record<string, unknown>).MCX_COPPER
    const data = snapshotToPriceData(snap)
    expect(data.copper.mcx).toBe(0)
    expect(data.copper.mcxChangePct).toBe(0)
    // A genuinely missing instrument key must be flagged stale — it should
    // never be narrated with the same confidence as a real reading.
    expect(data.copper.mcxStale).toBe(true)
  })

  test('propagates a carried-forward instrument\'s stale flag through to mcxStale', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-17T04:05:00.000Z'))
    const snap = makeSnapshot({
      instruments: { ...makeSnapshot().instruments, MCX_GOLD: makeInstrument(88200, 87700, 0.57, true) },
    })
    const data = snapshotToPriceData(snap)
    expect(data.gold.mcx).toBe(88200) // price/changePct still surfaced — carried forward, not hidden
    expect(data.gold.mcxChangePct).toBe(0.57)
    expect(data.gold.mcxStale).toBe(true)
  })

  test('a fresh (non-stale) instrument is not flagged stale', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-17T04:05:00.000Z'))
    const data = snapshotToPriceData(makeSnapshot())
    expect(data.gold.mcxStale).toBe(false)
  })

  test('optional minor metals appear only when present in the snapshot', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-17T04:05:00.000Z'))
    expect(snapshotToPriceData(makeSnapshot()).zinc).toBeUndefined()

    const withZinc = snapshotToPriceData(makeSnapshot({
      instruments: { ...makeSnapshot().instruments, MCX_ZINC: makeInstrument(250, 248, 0.8) },
    }))
    expect(withZinc.zinc?.mcx).toBe(250)
  })
})
