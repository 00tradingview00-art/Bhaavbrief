/**
 * scripts/lib/eiaWeekly.mjs — the week's EIA crude and gas storage changes.
 *
 * Every row must be filtered to ONE series. Asking these EIA routes for "the
 * two newest rows" returns two different series or regions for the same week,
 * and subtracting them published natural gas "draws" of 400–600 Bcf in weeks
 * when storage rose, and crude changes of 0.0M barrels.
 *
 * scripts/fetch-eia-data.mjs and lib/eia.ts use the same series from here.
 *
 * Crude is asked for by its official series id and every row must carry that
 * id. Until 29 Dec 2026 all three readers used process "SAE", which is total
 * crude INCLUDING the government reserve: 685.6M barrels, -6.0M, in a week the
 * headline commercial figure was 422.5M, -2.1M.
 */

import { describeEiaError } from './eiaError.mjs'

export const CRUDE_STOCKS = { // US commercial crude stocks, excluding the SPR, thousand barrels
  path: 'petroleum/stoc/wstk',
  facets: { series: 'WCESTUS1' },
}
export const GAS_STORAGE = { // Lower 48 working gas in storage, Bcf
  path: 'natural-gas/stor/wkly',
  facets: { duoarea: 'R48', product: 'EPG0', process: 'SWO' },
}

const DAY_MS = 86_400_000
// A week ending Friday is published 5 to 7 days later. Anything older is not news.
const MAX_AGE_DAYS = 8

export function eiaUrl(series, apiKey, length = 2) {
  const params = new URLSearchParams({
    api_key: apiKey, frequency: 'weekly', 'data[0]': 'value',
    'sort[0][column]': 'period', 'sort[0][direction]': 'desc', offset: '0', length: String(length),
  })
  for (const [name, value] of Object.entries(series.facets)) params.append(`facets[${name}][]`, value)
  return `https://api.eia.gov/v2/${series.path}/data/?${params}`
}

/** The rows, or [] if any of them is not the commercial crude series. */
export function commercialCrudeRows(rows) {
  const ok = Array.isArray(rows) && rows.every((row) => row.series === CRUDE_STOCKS.facets.series)
  return ok ? rows : []
}

/** Latest level and its change, or null unless the two rows are consecutive weeks. */
export function weeklyChange(rows) {
  const [latest, prior] = rows ?? []
  if (!latest || !prior) return null
  if (Date.parse(latest.period) - Date.parse(prior.period) !== 7 * DAY_MS) return null
  const value = Number(latest.value)
  const change = value - Number(prior.value)
  return Number.isFinite(change) ? { period: latest.period, value, change } : null
}

const direction = (change) => (change < 0 ? 'draw' : 'build')

/**
 * @param {{crudeRows: object[], gasRows: object[], last: {period?: string, gasPeriod?: string}, now: Date}} input
 * @returns the engine's EIA result, or null when neither report is new
 */
export function buildEiaResult({ crudeRows, gasRows, last, now }) {
  const crude = weeklyChange(crudeRows)
  if (!crude) return null
  const gas = weeklyChange(gasRows)
  const isNew = (report, seen) =>
    Boolean(report) && report.period !== seen && now.getTime() - Date.parse(report.period) <= MAX_AGE_DAYS * DAY_MS

  const crudeNew = isNew(crude, last?.period)
  const gasNew = isNew(gas, last?.gasPeriod)
  if (!crudeNew && !gasNew) return null

  const changeBarrels = crude.change * 1000
  return {
    period: crude.period,
    value: crude.value,
    gasPeriod: gas?.period ?? last?.gasPeriod,
    changeBarrels,
    isSignificant: crudeNew && Math.abs(changeBarrels) > 2_000_000,
    direction: direction(changeBarrels),
    summary: `EIA weekly crude inventory: ${direction(changeBarrels)} of ${Math.abs(changeBarrels / 1_000_000).toFixed(1)}M barrels for week ending ${crude.period}`,
    natGas: gasNew
      ? {
          period: gas.period,
          changeBcf: gas.change,
          isSignificant: Math.abs(gas.change) > 80,
          direction: direction(gas.change),
          summary: `EIA nat gas storage: ${direction(gas.change)} of ${Math.abs(gas.change).toFixed(0)} Bcf for week ending ${gas.period}`,
        }
      : null,
  }
}

async function fetchRows(series, apiKey, fetchImpl) {
  const res = await fetchImpl(eiaUrl(series, apiKey), { signal: AbortSignal.timeout(10000) })
  // Without the reason, a rejected key looks exactly like "no new print".
  if (!res.ok) throw new Error(describeEiaError(res.status, await res.text().catch(() => ''), apiKey))
  return (await res.json())?.response?.data ?? []
}

export async function fetchEiaWeekly({ apiKey, last, now = new Date(), fetchImpl = fetch }) {
  try {
    const crudeRows = commercialCrudeRows(await fetchRows(CRUDE_STOCKS, apiKey, fetchImpl))
    let gasRows = []
    try {
      gasRows = await fetchRows(GAS_STORAGE, apiKey, fetchImpl)
    } catch (err) {
      console.warn('EIA nat gas fetch failed:', err.message)
    }
    return buildEiaResult({ crudeRows, gasRows, last, now })
  } catch (err) {
    console.warn('EIA fetch failed:', err.message)
    return null
  }
}
