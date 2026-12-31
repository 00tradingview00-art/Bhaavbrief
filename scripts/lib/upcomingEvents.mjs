/**
 * scripts/lib/upcomingEvents.mjs — the real scheduled events the brief's
 * "Tomorrow:" line may name, taken from data/event-map.json.
 *
 * Without this list the generator had no event dates at all and guessed:
 * the 05 Oct 2026 brief put the CFTC COT report (released Fridays) on
 * "Tuesday", because the prompt forces any day name to be the next trading
 * day. Events whose stored date is already past (a manual-cadence entry not
 * yet refreshed by hand) are left out rather than shown with a wrong date.
 */

import { applyComputedDates } from './eventRules.mjs'

const IST_OFFSET_MS = 330 * 60 * 1000

const istDate = (date) => new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10)

// An event later today is written as "today", never by its weekday: the
// publish gate (scripts/lib/weekdayCheck.js) rejects a "Tomorrow:" line
// that names today's own day.
function formatIST(date, now) {
  if (istDate(date) === istDate(now)) {
    return 'today at ' + new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true,
    }).format(date) + ' IST'
  }
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long',
    hour: 'numeric', minute: '2-digit', hour12: true,
  }).format(date) + ' IST'
}

/**
 * @param {Array<object>} events        data/event-map.json `events`
 * @param {Date} now
 * @param {object|null} instruments     parsed data/kite-instruments.json
 * @param {string} nextTradingDate      YYYY-MM-DD (IST) of the next trading session
 * @param {number} [minCount=3]         always list at least this many upcoming events
 * @returns {Array<{id: string, name: string, whenIST: string, contracts: string[]}>}
 */
export function upcomingEvents(events, now, instruments, nextTradingDate, minCount = 3) {
  // End of the next trading day, IST.
  const windowEnd = new Date(Date.parse(`${nextTradingDate}T23:59:59Z`) - IST_OFFSET_MS)
  const future = applyComputedDates(events, now, instruments)
    .map(e => ({ e, at: new Date(e.next_release_utc) }))
    .filter(({ at }) => !Number.isNaN(at.getTime()) && at > now)
    .sort((a, b) => a.at - b.at)
  // Everything up to the end of the next session, topped up with the
  // nearest later events so the brief always has a real choice.
  const inWindow = future.filter(({ at }) => at <= windowEnd).length
  const chosen = future.slice(0, Math.max(inWindow, minCount))
  return chosen.map(({ e, at }) => ({
    id: e.id,
    name: e.name,
    whenIST: formatIST(at, now),
    contracts: e.affected_contracts ?? [],
  }))
}

const EIA_REPORTS = [
  ['eia_petroleum_status_report', 'EIA Weekly Petroleum Status Report (crude)'],
  ['eia_natural_gas_storage', 'EIA Natural Gas Storage Report'],
]

/**
 * The first release of each EIA report on or after a day (YYYY-MM-DD, IST).
 * @returns {{name: string, at: Date, today: boolean}[]}
 */
export function eiaReleases(day) {
  return applyComputedDates(
    EIA_REPORTS.map(([id]) => ({ id, cadence_type: 'rule_based', next_release_utc: '1970-01-01T00:00:00Z' })),
    new Date(`${day}T00:00:00+05:30`), null,
  ).map((event, i) => {
    const at = new Date(event.next_release_utc)
    return { name: EIA_REPORTS[i][1], at, today: istDate(at) === day }
  })
}

/**
 * The day each EIA report is out, for every mention of it and not only the
 * "Tomorrow:" line. The event list above drops a report once it is released,
 * and briefs then called it "tonight's" or gave it the next session's day.
 *
 * @param {string} today YYYY-MM-DD (IST) the brief is about
 * @param {Date} now
 */
export function eiaReleaseDaysBlock(today, now) {
  const rows = eiaReleases(today).map(({ name, at, today: isToday }) => {
    const when = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long',
      hour: 'numeric', minute: '2-digit', hour12: true,
    }).format(at) + ' IST'
    const note = !isToday ? 'NOT today' : at > now ? 'TODAY' : 'TODAY, already released'
    return `- ${name}: ${when} (${note})`
  })
  return [
    'EIA RELEASE DAYS. These apply to every sentence that mentions an EIA report:',
    ...rows,
    'Call a report "today\'s" or "tonight\'s" only if it is marked TODAY. Otherwise use the day and time listed here, never another day.',
  ].join('\n')
}

export function formatUpcomingEventsBlock(list) {
  if (list.length === 0) return '(no scheduled events found in the calendar)'
  return list.map(ev => `- ${ev.name} — ${ev.whenIST} (affects: ${ev.contracts.join(', ') || 'n/a'})`).join('\n')
}
