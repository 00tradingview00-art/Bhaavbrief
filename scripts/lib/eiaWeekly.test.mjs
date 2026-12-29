import { describe, it, expect } from 'vitest'
import { CRUDE_STOCKS, GAS_STORAGE, eiaUrl, commercialCrudeRows, weeklyChange, buildEiaResult, fetchEiaWeekly } from './eiaWeekly.mjs'

// EIA's published levels for the weeks ending 4 and 11 December 2026.
const CRUDE_ROWS = [{ period: '2026-12-11', value: '422481', series: 'WCESTUS1' }, { period: '2026-12-04', value: '424555', series: 'WCESTUS1' }]
const GAS_ROWS = [{ period: '2026-12-11', value: '3756' }, { period: '2026-12-04', value: '3811' }]
const NOW = new Date('2026-12-17T16:00:00Z')

describe('EIA weekly changes', () => {
  it('asks for one series each, never two arbitrary rows', () => {
    const gas = decodeURIComponent(eiaUrl(GAS_STORAGE, 'k'))
    for (const facet of ['facets[duoarea][]=R48', 'facets[product][]=EPG0', 'facets[process][]=SWO']) expect(gas).toContain(facet)
    const crude = decodeURIComponent(eiaUrl(CRUDE_STOCKS, 'k'))
    for (const facet of ['petroleum/stoc/wstk', 'facets[series][]=WCESTUS1']) expect(crude).toContain(facet)
  })

  it('refuses two rows from the same week (two regions, not two weeks)', () => {
    expect(weeklyChange([{ period: '2026-10-30', value: '3801' }, { period: '2026-10-30', value: '3185' }])).toBeNull()
  })

  it('reports the published change in Bcf and barrels', () => {
    const r = buildEiaResult({ crudeRows: CRUDE_ROWS, gasRows: GAS_ROWS, last: { period: '2026-12-04' }, now: NOW })
    expect(r.summary).toBe('EIA weekly crude inventory: draw of 2.1M barrels for week ending 2026-12-11')
    expect(r.isSignificant).toBe(true)
    expect(r.natGas.summary).toBe('EIA nat gas storage: draw of 55 Bcf for week ending 2026-12-11')
    expect(r.natGas.isSignificant).toBe(false)
  })

  it('is silent once both weeks have been seen', () => {
    const last = { period: '2026-12-11', gasPeriod: '2026-12-11' }
    expect(buildEiaResult({ crudeRows: CRUDE_ROWS, gasRows: GAS_ROWS, last, now: NOW })).toBeNull()
  })

  it('reports a new gas week without calling the old crude week news', () => {
    const last = { period: '2026-12-11', gasPeriod: '2026-12-04' }
    const r = buildEiaResult({ crudeRows: CRUDE_ROWS, gasRows: GAS_ROWS, last, now: NOW })
    expect(r.isSignificant).toBe(false)
    expect(r.natGas.changeBcf).toBe(-55)
  })

  it('does not present a week older than eight days as new', () => {
    expect(buildEiaResult({ crudeRows: CRUDE_ROWS, gasRows: GAS_ROWS, last: {}, now: new Date('2026-12-23T09:00:00Z') })).toBeNull()
  })

  it('refuses crude rows that include the government reserve', () => {
    expect(commercialCrudeRows(CRUDE_ROWS)).toHaveLength(2)
    expect(commercialCrudeRows([{ period: '2026-12-11', value: '685600', series: 'WCRSTUS1' }])).toEqual([])
    expect(commercialCrudeRows([{ period: '2026-12-11', value: '685600' }])).toEqual([])
  })

  it('keeps the crude result when the gas request fails', async () => {
    const fetchImpl = async (url) => (url.includes('natural-gas')
      ? new Response('nope', { status: 500 })
      : new Response(JSON.stringify({ response: { data: CRUDE_ROWS } })))
    const r = await fetchEiaWeekly({ apiKey: 'test-placeholder', last: {}, now: NOW, fetchImpl })
    expect(r.changeBarrels).toBe(-2_074_000)
    expect(r.natGas).toBeNull()
  })
})
