import { describe, it, expect } from 'vitest'
import { checkReleaseTimes, evergreenTimeFacts, timeFactsFor } from './releaseTimesCheck.mjs'

const WINTER = 'from early November to mid-March'

describe('checkReleaseTimes — one half of the year only, or a wrong time', () => {
  it.each([
    ['EIA', 'The EIA inventory report arrives every Wednesday at 8:00 PM IST.'],
    ['EIA', 'Watch the EIA Petroleum Status Report (Wednesdays, 8:30–9:00 PM IST).'],
    ['EIA', 'EIA storage data lands at 10:30 AM Eastern Time (8:00 PM IST) on Thursdays.'],
    ['CPI', 'US CPI prints at 6:00 PM IST.'],
    ['CPI', 'Non-farm payrolls are released at 7:00 p.m. IST on Friday.'],
    ['FOMC', 'The FOMC statement comes out at 02:00 IST.'],
    ['FOMC', 'The Fed decision at 11:30 PM IST moves gold.'],
    ['COMEX', 'COMEX gold settles at 1:30 AM IST.'],
    ['COMEX', 'COMEX/LME settlement prices are out daily at 11:30 PM and 6:30 AM IST.'],
    ['MCX close', 'MCX closes at 11:30 PM IST.'],
    ['MCX close', 'The MCX evening session (5:00 PM–11:30 PM IST) catches US data.'],
  ])('%s: %s', (event, sentence) => {
    const issues = checkReleaseTimes(sentence)
    expect(issues).toHaveLength(1)
    expect(issues[0]).toContain(event)
  })

  it('still rejects a season-scoped sentence whose value is wrong for that season', () => {
    expect(checkReleaseTimes(`The EIA report is out at 8:00 PM IST ${WINTER}.`)).toHaveLength(1)
  })

  it('does not let a month elsewhere in a list excuse a single value', () => {
    const s = 'Watch the EIA report (every Wednesday, 8:00 PM IST); OPEC ministers meet in June.'
    expect(checkReleaseTimes(s)).toHaveLength(1)
  })
})

describe('checkReleaseTimes — allowed', () => {
  it.each([
    `The EIA report is out at 8:00 PM IST, or 9:00 PM ${WINTER}.`,
    `The FOMC statement lands at 11:30 PM IST, or 12:30 AM ${WINTER}.`,
    `COMEX gold settles at 11:00 PM IST, or 12:00 AM ${WINTER}, around the time MCX closes at 11:30 PM or 11:55 PM IST.`,
    `MCX closes at 11:30 PM IST (11:55 PM ${WINTER}).`,
    'In early November the MCX session closes at 11:55 PM IST.',
    'US CPI is released at 8:30 AM US Eastern Time.',
    "India's CPI is published at 4:00 PM IST.",
    'MCX opens at 9:00 AM IST and the EIA report follows later in the week.',
    'MCX closes at 11:30 PM IST or 11:55 PM IST, so the Fed decision is felt at the next open.',
    'China PMI is published at 7:00 AM IST.',
  ])('%s', (sentence) => {
    expect(checkReleaseTimes(sentence)).toEqual([])
  })
})

describe('time facts for prompts', () => {
  it('gives an evergreen article both values, in wording the check accepts', () => {
    const facts = evergreenTimeFacts()
    expect(facts).toContain(`8:00 PM, or 9:00 PM ${WINTER}`)
    expect(facts).toContain(`11:30 PM, or 11:55 PM ${WINTER}`)
  })

  it('gives a dated piece the values in effect on its date', () => {
    expect(timeFactsFor('2026-07-15', new Date('2026-07-15T10:00:00+05:30'))).toMatch(/Petroleum[^\n]*8:00 pm IST \(TODAY\)/i)
    expect(timeFactsFor('2026-12-23')).toContain('MCX close (non-agri): 11:55 PM IST')
  })

  it('tells a flash writer that no EIA report is due (24 Dec 2026 articles said "today")', () => {
    const facts = timeFactsFor('2026-12-24', new Date('2026-12-24T16:00:00+05:30'))
    expect(facts).toMatch(/Petroleum[^\n]*30 December[^\n]*\(NOT today\)/i)
    expect(facts).toMatch(/Gas[^\n]*31 December[^\n]*\(NOT today\)/i)
    expect(facts).not.toContain('EIA petroleum and natural gas storage reports:')
  })

  it('gives the holiday time, not the usual one (gas at 10:30 PM on 23 Dec 2026)', () => {
    const facts = timeFactsFor('2026-12-23', new Date('2026-12-23T10:00:00+05:30'))
    expect(facts).toMatch(/Gas[^\n]*23 December[^\n]*10:30 pm IST \(TODAY\)/i)
  })
})
