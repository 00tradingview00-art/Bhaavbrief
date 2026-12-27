import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import { mergeHolidays } from './holidayMerge.mjs'
import {
  isTradingHoliday, getHolidayReopenMinutes, getHolidayEarlyCloseMinutes,
  getSpecialOpenWindowMinutes, holidayCalendarStatus,
} from './holidays.js'
import { isMcxOpen } from './mcxSession.js'

const onFile = JSON.parse(fs.readFileSync(new URL('../../data/market-holidays.json', import.meta.url), 'utf8'))

// MCX/TRD/719/2026, 22 December 2026, "Trading Holidays for the Calendar Year 2027"
const FULL_CLOSURES = ['2027-01-26', '2027-03-26', '2027-10-29']
const MORNING_CLOSED = ['2027-03-10', '2027-03-22', '2027-04-14', '2027-04-15', '2027-04-19', '2027-05-17', '2027-06-16']
const WEEKEND = ['2027-03-06', '2027-05-01', '2027-08-15', '2027-09-04', '2027-10-02', '2027-10-09', '2027-10-30', '2027-11-14', '2027-12-25']

describe('2027 MCX holidays', () => {
  it('lists exactly the dates in the circular', () => {
    const dates = onFile.map(h => h.date).filter(d => d.startsWith('2027'))
    expect(dates).toEqual([...FULL_CLOSURES, ...MORNING_CLOSED, ...WEEKEND].sort())
    expect(holidayCalendarStatus().latestYear).toBe(2027)
  })

  it('puts the weekend holidays on weekends and the rest on weekdays', () => {
    const isWeekend = d => [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())
    expect(WEEKEND.every(isWeekend)).toBe(true)
    expect([...FULL_CLOSURES, ...MORNING_CLOSED].some(isWeekend)).toBe(false)
  })

  it('reopens at 5 PM only on the morning-closed days', () => {
    for (const d of MORNING_CLOSED) expect(getHolidayReopenMinutes(d), d).toBe(17 * 60)
    for (const d of FULL_CLOSURES) expect(getHolidayReopenMinutes(d), d).toBeNull()
  })

  it("closes the evening session on New Year's Day", () => {
    expect(isTradingHoliday('2027-01-01')).toBe(false)
    expect(getHolidayEarlyCloseMinutes('2027-01-01')).toBe(17 * 60)
    expect(isMcxOpen(new Date('2027-01-01T06:30:00Z'))).toBe(true)  // 12:00 IST
    expect(isMcxOpen(new Date('2027-01-01T13:30:00Z'))).toBe(false) // 19:00 IST
  })

  it('has no Muhurat window for 29 October until MCX announces the time', () => {
    expect(getSpecialOpenWindowMinutes('2027-10-29')).toBeNull()
  })
})

describe('weekly NSE fetch', () => {
  const h = (date, description = '') => ({ date, description })

  it('keeps 2027 when NSE still lists only 2026', () => {
    const nse2026 = onFile.filter(x => x.date.startsWith('2026'))
    expect(mergeHolidays(onFile, nse2026)).toEqual(onFile)
  })

  it('does not let NSE change a year taken from the MCX circular', () => {
    const merged = mergeHolidays(onFile, [h('2027-01-26'), h('2027-02-19', 'On NSE only')])
    expect(merged).toEqual(onFile)
  })

  it('still takes NSE changes for other years', () => {
    expect(mergeHolidays([h('2026-01-26'), h('2026-05-01')], [h('2026-01-26'), h('2026-05-02')], ['2027']))
      .toEqual([h('2026-01-26'), h('2026-05-02')])
  })
})
