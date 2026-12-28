import { hasSessionOverride, isTradingHoliday } from './holidays.js'

// Pure edits to data/market-pulse-history.json: [{ date, ivix, volPremium? }],
// oldest first, one entry per trading day.

/** Same rule as tradingSessionDate(): a half-holiday still has a session. */
export const hadSession = date => !isTradingHoliday(date) || hasSessionOverride(date)

const percent = (raw, name, min, max) => {
  const n = Number(raw)
  if (raw === '' || !Number.isFinite(n) || n < min || n > max) throw new Error(`Bad ${name}: ${JSON.stringify(raw)}`)
  return Number(n.toFixed(2))
}

/** Adds one day's reading, or replaces it if the job runs twice. */
export function addReading(history, { date, ivix, volPremium }) {
  const isDate = /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') && new Date(`${date}T00:00:00Z`).toJSON()?.startsWith(date)
  if (!isDate) throw new Error(`Bad date: ${JSON.stringify(date)}`)
  if (!hadSession(date)) throw new Error(`${date} is not a trading day`)
  const entry = { date, ivix: percent(ivix, 'iVIX', 1, 300) }
  if (volPremium) entry.volPremium = percent(volPremium, 'vol premium', -300, 300)
  return [...history.filter(e => e.date !== date), entry].sort((a, b) => a.date.localeCompare(b.date))
}

/** One entry per line, so each night's commit is a one-line change. */
export const formatHistory = history => `[\n${history.map(e => `  ${JSON.stringify(e)}`).join(',\n')}\n]\n`
