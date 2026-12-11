import { describe, it, expect } from 'vitest'
import {
  parseNiftyOptions, pickNearestExpiry, pickAtm, candleEnd, parseKiteTime,
  analyseLeg, pctChange, istDate, type HourCandle,
} from './niftyAtm'

const CSV = [
  'instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange',
  '1001,1,NIFTY26D1525900CE,"NIFTY",0,2026-12-15,25900,0.05,75,CE,NFO-OPT,NFO',
  '1002,2,NIFTY26D1525900PE,"NIFTY",0,2026-12-15,25900,0.05,75,PE,NFO-OPT,NFO',
  '1003,3,NIFTY26D1525950CE,"NIFTY",0,2026-12-15,25950,0.05,75,CE,NFO-OPT,NFO',
  '1004,4,NIFTY26D1525950PE,"NIFTY",0,2026-12-15,25950,0.05,75,PE,NFO-OPT,NFO',
  '1005,5,NIFTY26D1526000CE,"NIFTY",0,2026-12-15,26000,0.05,75,CE,NFO-OPT,NFO',
  '1009,9,NIFTY26D2225950CE,"NIFTY",0,2026-12-22,25950,0.05,75,CE,NFO-OPT,NFO',
  '1010,10,NIFTY26D2225950PE,"NIFTY",0,2026-12-22,25950,0.05,75,PE,NFO-OPT,NFO',
  '1011,11,NIFTY26D0925950CE,"NIFTY",0,2026-12-09,25950,0.05,75,CE,NFO-OPT,NFO',
  '2001,21,BANKNIFTY26DEC59000CE,"BANKNIFTY",0,2026-12-30,59000,0.05,35,CE,NFO-OPT,NFO',
  '3001,31,NIFTY26DECFUT,"NIFTY",0,2026-12-29,0,0.1,75,FUT,NFO-FUT,NFO',
].join('\r\n')

// 11 Dec 2026, 11:20 IST
const NOW = new Date('2026-12-11T05:50:00Z')

describe('parseNiftyOptions', () => {
  it('keeps only NIFTY index options, not BANKNIFTY or futures', () => {
    const opts = parseNiftyOptions(CSV)
    expect(opts.map(o => o.token).sort()).toEqual([1001, 1002, 1003, 1004, 1005, 1009, 1010, 1011])
    expect(opts[0]).toMatchObject({ tradingsymbol: 'NIFTY26D1525900CE', expiry: '2026-12-15', strike: 25900, type: 'CE', lotSize: 75 })
  })
  it('returns nothing for an unexpected header', () => {
    expect(parseNiftyOptions('a,b,c\n1,2,3')).toEqual([])
  })
})

describe('pickNearestExpiry', () => {
  it('skips expired contracts and picks the nearest upcoming expiry', () => {
    expect(pickNearestExpiry(parseNiftyOptions(CSV), NOW)).toBe('2026-12-15')
  })
  it('still uses today on expiry day (IST date, not UTC)', () => {
    // 15 Dec 2026 00:30 IST is still 14 Dec in UTC
    expect(istDate(new Date('2026-12-14T19:00:00Z'))).toBe('2026-12-15')
    expect(pickNearestExpiry(parseNiftyOptions(CSV), new Date('2026-12-14T19:00:00Z'))).toBe('2026-12-15')
  })
})

describe('pickAtm', () => {
  const opts = parseNiftyOptions(CSV)
  it('picks the strike closest to spot that has both legs', () => {
    expect(pickAtm(opts, '2026-12-15', 25940)?.strike).toBe(25950)
    // 26000 has no PE, so 25950 wins even when spot is 25995
    expect(pickAtm(opts, '2026-12-15', 25995)?.strike).toBe(25950)
  })
  it('breaks a tie toward the lower strike', () => {
    expect(pickAtm(opts, '2026-12-15', 25925)?.strike).toBe(25900)
  })
  it('returns the call and put of that strike', () => {
    const atm = pickAtm(opts, '2026-12-15', 25940)!
    expect(atm.ce.token).toBe(1003)
    expect(atm.pe.token).toBe(1004)
  })
})

describe('candle timing', () => {
  it('parses Kite +0530 timestamps', () => {
    expect(parseKiteTime('2026-12-11T09:15:00+0530')).toBe(Date.parse('2026-12-11T03:45:00Z'))
  })
  it('a normal hour ends 60 minutes after it starts', () => {
    const s = parseKiteTime('2026-12-11T10:15:00+0530')
    expect(candleEnd(s) - s).toBe(60 * 60_000)
  })
  it('the 15:15 candle ends at the 15:30 close', () => {
    const s = parseKiteTime('2026-12-11T15:15:00+0530')
    expect(candleEnd(s) - s).toBe(15 * 60_000)
  })
})

describe('pctChange', () => {
  it('rounds to two decimals and guards zero or missing values', () => {
    expect(pctChange(100, 130)).toBe(30)
    expect(pctChange(80, 100.5)).toBe(25.63)
    expect(pctChange(0, 10)).toBeNull()
    expect(pctChange(null, 10)).toBeNull()
  })
})

const candle = (start: string, close: number, complete = true): HourCandle =>
  ({ start, open: close, high: close, low: close, close, volume: 1, complete })

describe('analyseLeg', () => {
  const leg = { tradingsymbol: 'NIFTY26D1525950CE', token: 1003 }

  it('signals when the last completed hour closed 30% above the hour before', () => {
    const r = analyseLeg(leg, 140, [
      candle('2026-12-11T09:15:00+0530', 100),
      candle('2026-12-11T10:15:00+0530', 130),
      candle('2026-12-11T11:15:00+0530', 140, false),
    ], NOW, 30)
    expect(r.lastHour?.start).toBe('2026-12-11T10:15:00+0530')
    expect(r.hourChangePct).toBe(30)
    expect(r.liveChangePct).toBe(7.69)
    expect(r.lastHourFresh).toBe(true)
    expect(r.signal).toBe(true)
  })

  it('does not signal below the threshold', () => {
    const r = analyseLeg(leg, 120, [
      candle('2026-12-11T09:15:00+0530', 100),
      candle('2026-12-11T10:15:00+0530', 129.9),
    ], NOW, 30)
    expect(r.signal).toBe(false)
  })

  it('does not repeat an old signal when no new hour has finished (holiday, weekend, after close)', () => {
    const r = analyseLeg(leg, 130, [
      candle('2026-12-10T14:15:00+0530', 100),
      candle('2026-12-10T15:15:00+0530', 140),
    ], NOW, 30)
    expect(r.hourChangePct).toBe(40)
    expect(r.lastHourFresh).toBe(false)
    expect(r.signal).toBe(false)
  })

  it('compares the first hour of the day with the previous session close', () => {
    const at1020 = new Date('2026-12-11T04:50:00Z')
    const r = analyseLeg(leg, 70, [
      candle('2026-12-10T15:15:00+0530', 50),
      candle('2026-12-11T09:15:00+0530', 66),
      candle('2026-12-11T10:15:00+0530', 70, false),
    ], at1020, 30)
    expect(r.prevHour?.start).toBe('2026-12-10T15:15:00+0530')
    expect(r.hourChangePct).toBe(32)
    expect(r.signal).toBe(true)
  })

  it('handles no candles', () => {
    const r = analyseLeg(leg, null, [], NOW, 30)
    expect(r).toMatchObject({ lastHour: null, hourChangePct: null, liveChangePct: null, signal: false })
  })
})
