import { describe, it, expect } from 'vitest'
import { applyComputedDates } from './eventRules.mjs'

const now = new Date('2026-09-30T06:00:00Z') // Wed

describe('applyComputedDates', () => {
  it('rolls a past weekly event to its next occurrence', () => {
    const [api] = applyComputedDates(
      [{ id: 'api_crude_inventories', cadence_type: 'rule_based', next_release_utc: '2026-09-29T20:30:00.000Z' }],
      now, null,
    )
    expect(api.next_release_utc).toBe('2026-10-06T20:30:00.000Z') // next Tue
  })

  it('rolls a past daily event to the next day it fires', () => {
    const e = { id: 'noaa_weather_outlook', cadence_type: 'rule_based', next_release_utc: '2026-07-10T12:00:00Z' }
    expect(applyComputedDates([e], now, null)[0].next_release_utc).toBe('2026-09-30T20:00:00.000Z') // same day, later
    expect(applyComputedDates([e], new Date('2026-09-30T21:00:00Z'), null)[0].next_release_utc)
      .toBe('2026-10-01T20:00:00.000Z') // already out today → tomorrow
  })

  it('resolves EIA/API US/Eastern-anchored rules to the EDT offset while US daylight saving is in effect', () => {
    const [api] = applyComputedDates(
      [{ id: 'api_crude_inventories', cadence_type: 'rule_based', next_release_utc: '2026-09-29T20:30:00.000Z' }],
      now, null, // now = 2026-09-30, still EDT
    )
    expect(api.next_release_utc).toBe('2026-10-06T20:30:00.000Z') // Tue, 4:30pm ET = 20:30 UTC under EDT
  })

  it('resolves EIA/API US/Eastern-anchored rules to the EST offset once US daylight saving ends (the actual bug both audits found)', () => {
    const winterNow = new Date('2026-11-09T06:00:00Z') // Monday, after DST ended 1 Nov 2026
    const [gas] = applyComputedDates(
      [{ id: 'eia_natural_gas_storage', cadence_type: 'rule_based', next_release_utc: '2026-11-05T14:30:00.000Z' }],
      winterNow, null,
    )
    expect(gas.next_release_utc).toBe('2026-11-12T15:30:00.000Z') // Thu, 10:30am ET = 15:30 UTC under EST, not 14:30
    const [api] = applyComputedDates(
      [{ id: 'api_crude_inventories', cadence_type: 'rule_based', next_release_utc: '2026-11-03T20:30:00.000Z' }],
      winterNow, null,
    )
    expect(api.next_release_utc).toBe('2026-11-10T21:30:00.000Z') // Tue, 4:30pm ET = 21:30 UTC under EST, not 20:30
  })

  it('resolves the DST status of the target date, not the run date, across the EDT→EST changeover week', () => {
    // `now` (30 Oct) is still EDT, but the next Thursday occurrence (5 Nov)
    // falls after DST ends (1 Nov) — the result must use EST (15:30 UTC),
    // not the 14:30 UTC that `now`'s own DST status would suggest.
    const e = { id: 'eia_natural_gas_storage', cadence_type: 'rule_based', next_release_utc: '2026-10-29T14:30:00.000Z' }
    expect(applyComputedDates([e], new Date('2026-10-30T06:00:00Z'), null)[0].next_release_utc)
      .toBe('2026-11-05T15:30:00.000Z')
  })

  it('applies a HOLIDAY_OVERRIDES entry when the regular rule would land on the date it replaces (Thanksgiving: EIA gas moves earlier, Wed instead of Thu)', () => {
    const e = { id: 'eia_natural_gas_storage', cadence_type: 'rule_based', next_release_utc: '2026-11-19T15:30:00.000Z' }
    const monday = new Date('2026-11-23T06:00:00Z') // regular rule would land on Thu 26 Nov
    expect(applyComputedDates([e], monday, null)[0].next_release_utc).toBe('2026-11-25T17:00:00.000Z') // Wed 25 Nov, 12:00 ET = 17:00 UTC
  })

  it('applies a HOLIDAY_OVERRIDES entry that shifts later in the week (Veterans Day: EIA petroleum moves to Thu instead of Wed)', () => {
    const e = { id: 'eia_petroleum_status_report', cadence_type: 'rule_based', next_release_utc: '2026-11-04T15:30:00.000Z' }
    const monday = new Date('2026-11-09T06:00:00Z') // regular rule would land on Wed 11 Nov
    expect(applyComputedDates([e], monday, null)[0].next_release_utc).toBe('2026-11-12T17:00:00.000Z') // Thu 12 Nov, 12:00 ET = 17:00 UTC
  })

  it('advances past an overridden week once the override itself has already fired, instead of returning its now-past instant (caught by Vercel review on PR #2000)', () => {
    const e = { id: 'eia_natural_gas_storage', cadence_type: 'rule_based', next_release_utc: '2026-11-19T15:30:00.000Z' }
    // The override fires Wed 25 Nov 17:00 UTC; the regular (cancelled) Thu
    // slot it replaces would have been Thu 26 Nov 15:30 UTC. Any `now` in
    // that whole window must advance to the following week, never echo the
    // override's own now-past instant.
    for (const nowStr of ['2026-11-25T18:00:00Z', '2026-11-26T00:00:00Z', '2026-11-26T10:00:00Z']) {
      const result = applyComputedDates([e], new Date(nowStr), null)[0]
      expect(result.next_release_utc).toBe('2026-12-03T15:30:00.000Z') // next Thu, not the stale override
    }
  })

  it('still surfaces a still-upcoming later-in-week override even after the regular slot it replaced would have fired', () => {
    const e = { id: 'eia_petroleum_status_report', cadence_type: 'rule_based', next_release_utc: '2026-11-04T15:30:00.000Z' }
    // The regular (cancelled) Wed slot would have been 11 Nov 15:30 UTC; the
    // override fires later, Thu 12 Nov 17:00 UTC. `now` values after the
    // former but before the latter must still find the override, not skip
    // straight to the following week the way a plain nextOccurrenceEastern
    // call would.
    for (const nowStr of ['2026-11-11T16:00:00Z', '2026-11-11T20:00:00Z']) {
      const result = applyComputedDates([e], new Date(nowStr), null)[0]
      expect(result.next_release_utc).toBe('2026-11-12T17:00:00.000Z')
    }
  })

  it('does not apply a HOLIDAY_OVERRIDES entry to a week it was not written for', () => {
    const e = { id: 'eia_natural_gas_storage', cadence_type: 'rule_based', next_release_utc: '2026-11-12T15:30:00.000Z' }
    const monday = new Date('2026-11-16T06:00:00Z') // regular rule lands on Thu 19 Nov — no override for that date
    expect(applyComputedDates([e], monday, null)[0].next_release_utc).toBe('2026-11-19T15:30:00.000Z')
  })

  it('leaves an upcoming weekly event alone', () => {
    const e = { id: 'eia_natural_gas_storage', cadence_type: 'rule_based', next_release_utc: '2026-10-01T14:30:00.000Z' }
    expect(applyComputedDates([e], now, null)[0]).toBe(e)
  })

  it('takes MCX expiry dates from the live front-month contracts', () => {
    const [gold, silver] = applyComputedDates(
      [
        { id: 'mcx_expiry_gold', cadence_type: 'mcx_expiry', next_release_utc: '2026-08-05T17:55:00Z' },
        { id: 'mcx_expiry_silver', cadence_type: 'mcx_expiry', next_release_utc: '2026-09-04T17:55:00Z' },
      ],
      now,
      { gold: { expiry: '2026-10-05' }, silver: { expiry: '2026-12-04' } },
    )
    expect(gold.next_release_utc).toBe('2026-10-05T18:00:00.000Z') // 11:30 PM IST
    expect(silver.next_release_utc).toBe('2026-12-04T18:25:00.000Z') // 11:55 PM IST, US winter time
  })

  it('changes the expiry time with the US clock (second Sunday of March, first of November)', () => {
    const at = (expiry) => applyComputedDates(
      [{ id: 'mcx_expiry_crude', cadence_type: 'mcx_expiry', next_release_utc: '2026-12-18T17:55:00Z' }],
      now, { crude: { expiry } })[0].next_release_utc
    expect(at('2027-01-19')).toBe('2027-01-19T18:25:00.000Z')
    expect(at('2027-03-12')).toBe('2027-03-12T18:25:00.000Z')
    expect(at('2027-03-15')).toBe('2027-03-15T18:00:00.000Z')
    expect(at('2027-11-05')).toBe('2027-11-05T18:00:00.000Z')
    expect(at('2027-11-08')).toBe('2027-11-08T18:25:00.000Z')
  })

  it('keeps an expiry event unchanged when the contract file lacks it', () => {
    const e = { id: 'mcx_expiry_nickel', cadence_type: 'mcx_expiry', next_release_utc: '2026-07-15T17:55:00Z' }
    expect(applyComputedDates([e], now, {})[0]).toBe(e)
  })

  it('never touches manual events', () => {
    const e = { id: 'us_cpi', cadence_type: 'manual', next_release_utc: '2026-09-11T12:30:00Z' }
    expect(applyComputedDates([e], now, { gold: { expiry: '2026-10-05' } })[0]).toBe(e)
  })

  it('corrects a saved future date that a holiday exception has cancelled (Christmas 2026: gas on Wed 23)', () => {
    const e = { id: 'eia_natural_gas_storage', cadence_type: 'rule_based', next_release_utc: '2026-12-24T15:30:00.000Z' }
    const wednesdayMorning = new Date('2026-12-23T06:00:00Z')
    expect(applyComputedDates([e], wednesdayMorning, null)[0].next_release_utc).toBe('2026-12-23T17:00:00.000Z')
    const afterRelease = new Date('2026-12-23T18:00:00Z')
    expect(applyComputedDates([e], afterRelease, null)[0].next_release_utc).toBe('2026-12-31T15:30:00.000Z')
  })

  it('knows the 2027 holiday weeks (Martin Luther King Jr. Day: petroleum on Thu 21 Jan)', () => {
    const e = { id: 'eia_petroleum_status_report', cadence_type: 'rule_based', next_release_utc: '2027-01-13T15:30:00.000Z' }
    expect(applyComputedDates([e], new Date('2027-01-18T06:00:00Z'), null)[0].next_release_utc).toBe('2027-01-21T17:00:00.000Z')
  })
})
