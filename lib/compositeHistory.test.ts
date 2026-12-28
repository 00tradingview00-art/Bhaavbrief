import { describe, expect, test } from 'vitest'
import { priorSessionReading } from './compositeHistory'

// 2026-10-05..09 are Mon–Fri trading sessions; 10 and 11 Oct are the weekend.
const ENTRIES = [
  { date: '2026-10-06', value: 36.8 },
  { date: '2026-10-07', value: 36.2 },
  { date: '2026-10-08', value: 36.0 },
  { date: '2026-10-09', value: 36.2 },
]

// 12:00 IST on the given IST date.
const istNoon = (date: string) => new Date(`${date}T06:30:00Z`)

describe('priorSessionReading', () => {
  test('mid-session, returns the last completed session, not today', () => {
    expect(priorSessionReading(ENTRIES, istNoon('2026-10-12'))).toEqual({ date: '2026-10-09', value: 36.2 })
  })

  test('once today has been stored, it is excluded as the live session', () => {
    const withToday = [...ENTRIES, { date: '2026-10-12', value: 37.5 }]
    expect(priorSessionReading(withToday, istNoon('2026-10-12'))).toEqual({ date: '2026-10-09', value: 36.2 })
  })

  test('after midnight, the session still resolves to the day that just closed', () => {
    // 00:30 IST on 13 Oct belongs to the 12 Oct session.
    const withMonday = [...ENTRIES, { date: '2026-10-12', value: 37.5 }]
    expect(priorSessionReading(withMonday, new Date('2026-10-12T19:00:00Z'))).toEqual({ date: '2026-10-09', value: 36.2 })
  })

  test('on a weekend the newest stored close is the live value, so it compares to the day before', () => {
    expect(priorSessionReading(ENTRIES, istNoon('2026-10-11'))).toEqual({ date: '2026-10-08', value: 36.0 })
  })

  test('returns null with no history, or with only the live session stored', () => {
    expect(priorSessionReading([], istNoon('2026-10-12'))).toBeNull()
    expect(priorSessionReading([{ date: '2026-10-12', value: 37.5 }], istNoon('2026-10-12'))).toBeNull()
  })

  test('returns null when the previous session was never saved, rather than an older close', () => {
    const entries = [{ date: '2026-12-17', value: 45.8 }, { date: '2026-12-18', value: 41.8 }]
    expect(priorSessionReading(entries, istNoon('2026-12-28'))).toBeNull() // Monday; 21-24 Dec missing
    expect(priorSessionReading(entries, istNoon('2026-12-27'))).toBeNull() // Sunday
    expect(priorSessionReading(entries, istNoon('2026-12-21'))).toEqual({ date: '2026-12-18', value: 41.8 })
  })

  test('comes back as soon as one session has been saved', () => {
    const entries = [{ date: '2026-12-18', value: 41.8 }, { date: '2026-12-28', value: 40.7 }]
    expect(priorSessionReading(entries, istNoon('2026-12-29'))).toEqual({ date: '2026-12-28', value: 40.7 })
  })

  test('a half-holiday counts as a session', () => {
    const entries = [{ date: '2026-12-31', value: 40 }, { date: '2027-01-01', value: 39 }] // 1 Jan: morning only
    expect(priorSessionReading(entries, istNoon('2027-01-04'))).toEqual({ date: '2027-01-01', value: 39 })
    expect(priorSessionReading(entries, istNoon('2027-01-02'))).toEqual({ date: '2026-12-31', value: 40 }) // Saturday
  })
})
