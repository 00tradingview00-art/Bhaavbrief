/**
 * scripts/lib/eventSurprise.mjs — splits historical event-reaction moves into
 * "release was above its own trailing average" vs "below" buckets, instead of
 * comparing against a third-party consensus estimate. data/event-map.json's
 * header note is explicit: this repo never scrapes consensus estimates from
 * third-party calendars (ToS risk, product decision) — so "surprise" here is
 * measured against the release series' own history (e.g. EIA's own past
 * storage/inventory changes), not an external forecast.
 */

const DAY_MS = 86_400_000
// EIA crude is published 5 days after its week ends, gas 6, COT 3. A holiday
// adds a day or two. The next week's report is always further away.
const MAX_RELEASE_LAG_DAYS = 8

/**
 * Pairs each price reaction with the report published that day, by date.
 * Pairing by position went wrong as soon as the report series fell behind:
 * every move was then matched with an older week's number.
 *
 * @param {(number|null)[]} rawMoves - one per occurrence, null when no reaction day
 * @param {{period: string, value: number}[]} recentValues - most recent first
 * @param {Date[]} occurrences - release dates, same order as rawMoves
 */
export function pairOccurrencesWithValues(rawMoves, recentValues, occurrences) {
  const pairedValues = []
  const pairedMoves = []
  rawMoves.forEach((move, i) => {
    if (move == null) return
    const released = occurrences[i].getTime()
    const report = recentValues.find(({ period }) => {
      const lagDays = (released - Date.parse(period)) / DAY_MS
      return lagDays > 0 && lagDays <= MAX_RELEASE_LAG_DAYS
    })
    if (!report) return
    pairedValues.push(report.value)
    pairedMoves.push(move)
  })
  return { pairedValues, pairedMoves }
}

/**
 * @param {number[]} releaseValues - historical release values, releaseValues[i]
 *   must correspond to moves[i] (same occurrence). Any consistent order works.
 * @param {number[]} moves - absolute % price reaction for the same occurrences.
 * @param {number} minSampleSize - a bucket smaller than this is reported as
 *   null rather than a noisy stat from a handful of points.
 */
export function splitMovesBySurprise(releaseValues, moves, minSampleSize = 3) {
  if (releaseValues.length !== moves.length || releaseValues.length === 0) return null
  const baselineAvg = releaseValues.reduce((a, b) => a + b, 0) / releaseValues.length

  const above = []
  const below = []
  for (let i = 0; i < releaseValues.length; i++) {
    (releaseValues[i] > baselineAvg ? above : below).push(moves[i])
  }

  const summarize = (arr) => (arr.length >= minSampleSize
    ? {
        avgAbsMovePct: Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 100) / 100,
        maxAbsMovePct: Math.round(Math.max(...arr) * 100) / 100,
        sampleSize: arr.length,
      }
    : null)

  return {
    baselineAvg: Math.round(baselineAvg * 100) / 100,
    aboveAvg: summarize(above),
    belowAvg: summarize(below),
  }
}
