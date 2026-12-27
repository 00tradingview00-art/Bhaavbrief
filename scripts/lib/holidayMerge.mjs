/**
 * scripts/lib/holidayMerge.mjs — combine NSE's weekly holiday list with the
 * dates already on file, without losing the ones checked by hand.
 *
 * fetch-holidays.js used to overwrite market-holidays.json with whatever NSE
 * returned. NSE lists one year at a time, so that would drop next year's dates
 * every Sunday until NSE publishes them, then replace them with NSE's own list,
 * which includes days MCX trades normally.
 */

/**
 * Years entered from MCX's own annual circular. The weekly NSE fetch never
 * changes these.
 * 2027: MCX/TRD/719/2026, 22 December 2026, "Trading Holidays for the Calendar Year 2027"
 * https://www.mcxindia.com/docs/default-source/circulars/english/2026/december/circular-719-2026.pdf
 */
export const MCX_CIRCULAR_YEARS = ['2027']

const yearOf = h => h.date.slice(0, 4)

/** NSE replaces the years it lists, except circular years; other years are kept. */
export function mergeHolidays(existing, fetched, circularYears = MCX_CIRCULAR_YEARS) {
  const fromNse = fetched.filter(h => !circularYears.includes(yearOf(h)))
  const nseYears = new Set(fromNse.map(yearOf))
  return [...existing.filter(h => !nseYears.has(yearOf(h))), ...fromNse]
    .sort((a, b) => a.date.localeCompare(b.date))
}
