/**
 * scripts/lib/releaseTimesCheck.mjs — IST times that move with US daylight saving.
 *
 * US releases are fixed in US Eastern time, so in IST each has two values: one
 * while US daylight saving is on and one while it is off. The MCX close moves
 * too. Evergreen articles kept stating a single value (or a wrong one), so the
 * same table now feeds the writer's prompt and rejects a draft that gives only
 * one half of the year.
 *
 * Deliberately narrow: a sentence fires only when it names one of these events,
 * is in IST, states a time in that event's part of the day, and does not also
 * carry both correct values. A sentence that says which half of the year it
 * means ("11:55 PM IST in early November") passes if the value is right for
 * that half. US Eastern times are ignored.
 */

import {
  MCX_CLOSE_MINUTES_IST_US_DST, MCX_CLOSE_MINUTES_IST_WINTER, formatMinutesIST, isUsDst,
} from './mcxHours.js'
import { eiaReleaseDaysBlock } from './upcomingEvents.mjs'

const at = (h, m = 0) => h * 60 + m
const WINTER_SPAN = 'from early November to mid-March'
const MCX_CLOSE = [MCX_CLOSE_MINUTES_IST_US_DST, MCX_CLOSE_MINUTES_IST_WINTER]

// summerWinter: [while US daylight saving is on, while it is off]
const EVENTS = [
  {
    name: 'EIA petroleum and natural gas storage reports',
    isEia: true,
    cue: /\bEIA\b|Petroleum Status Report|\b(?:storage|inventory) report/i,
    summerWinter: [at(20), at(21)],
    window: (t) => t >= at(17) && t < at(23),
  },
  {
    name: 'US CPI and jobs report',
    cue: /\bCPI\b|non-?farm|\bpayrolls\b|\bjobs report/i,
    skip: /\bIndia(?:n|'s)? (?:CPI|inflation)\b|\bMoSPI\b/i,
    summerWinter: [at(18), at(19)],
    window: (t) => t >= at(17) && t < at(23),
  },
  {
    name: 'FOMC rate statement',
    cue: /\bFOMC\b|\bFed(?:eral Reserve)?(?:'s)? (?:rate )?(?:decision|statement|announcement)/i,
    summerWinter: [at(23, 30), at(0, 30)],
    window: (t) => t >= at(18) || t < at(6),
  },
  {
    name: 'COMEX gold daily settlement',
    cue: /COMEX[^.]{0,60}\bsettle|\bsettle\w*[^.]{0,40}COMEX/i,
    summerWinter: [at(23), at(0)],
    window: (t) => t >= at(18) || t < at(6),
  },
  {
    name: 'MCX close (non-agri)',
    isMcxClose: true,
    cue: /\bMCX\b[^.]{0,40}\b(?:clos(?:e|es|ing)|session)\b|\bclos(?:e|ing) (?:of|on) (?:the )?MCX\b/i,
    summerWinter: MCX_CLOSE,
    window: (t) => t >= at(23),
  },
]

// "in early November", "during summer" — and only next to the IST time itself,
// so a month elsewhere in a long list sentence excuses nothing.
const seasonNextToIst = (words) => {
  const phrase = String.raw`\b(?:in|during|from)\s+(?:the\s+)?(?:early\s+|late\s+|mid-)?(?:${words})\b`
  return new RegExp(String.raw`${phrase}[^;|]{0,60}\bIST\b|\bIST\b[^;|]{0,30}${phrase}`, 'i')
}
const WINTER_CUE = seasonNextToIst('winter|November|December|January|February')
const SUMMER_CUE = seasonNextToIst('summer|April|June|July|August|September|October')

/** True when the sentence names one half of the year and its times are right for it. */
function rightForNamedSeason(sentence, event, times) {
  const winter = WINTER_CUE.test(sentence)
  if (winter === SUMMER_CUE.test(sentence)) return false
  return times.includes(event.summerWinter[winter ? 1 : 0]) && !times.includes(event.summerWinter[winter ? 0 : 1])
}

const label = (t) => formatMinutesIST(t)

/** Facts for the prompt of an evergreen article, which must hold all year. */
export function evergreenTimeFacts() {
  return [
    `If you give any of these in IST, give both values, written like "${label(at(20))} IST, or ${label(at(21))} ${WINTER_SPAN}":`,
    ...EVENTS.map((e) => `- ${e.name}: ${label(e.summerWinter[0])}, or ${label(e.summerWinter[1])} ${WINTER_SPAN}`),
    'Never state any other IST time for these events.',
  ].join('\n')
}

/**
 * Facts for a dated piece: the IST values in effect on `dateStr` (YYYY-MM-DD).
 * EIA is given with its release days, not just a time: handed a bare "9:00 PM",
 * flash articles placed the report "today" on days when none was due.
 */
export function timeFactsFor(dateStr, now = new Date()) {
  const i = isUsDst(dateStr) ? 0 : 1
  return [
    `IST times in effect on ${dateStr} (use these exactly; do not work out your own):`,
    ...EVENTS.filter((e) => !e.isEia).map((e) => `- ${e.name}: ${label(e.summerWinter[i])} IST`),
    eiaReleaseDaysBlock(dateStr, now),
  ].join('\n')
}

// "8:00–8:30 PM" → "8:00 PM–8:30 PM", so both ends of a range are read.
const RANGE_RE = /\b(\d{1,2}(?::\d{2})?)(\s*[–-]\s*)(\d{1,2}(?::\d{2})?\s*([ap])\.?m\b)/gi
const TIME_RE = /\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\b\.?|\b([01]?\d|2[0-3]):([0-5]\d)\b|\bmidnight\b/gi
const US_ZONE_RE = /^\s*(?:US )?(?:Eastern|ET\b|EST\b|EDT\b)/i

function istTimes(sentence) {
  const s = sentence.replace(RANGE_RE, '$1 $4m$2$3')
  const times = []
  for (const m of s.matchAll(TIME_RE)) {
    if (US_ZONE_RE.test(s.slice(m.index + m[0].length))) continue
    if (m[1] !== undefined) times.push(at((Number(m[1]) % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0), Number(m[2] ?? 0)))
    else if (m[4] !== undefined) times.push(at(Number(m[4]), Number(m[5])))
    else times.push(0)
  }
  return times
}

function sentences(text) {
  return text.replace(/\bU\.S\./g, 'US').replace(/\b([ap])\.m\./gi, '$1m')
    .split(/(?<=[.!?])\s+(?=[A-Z*#\-|>(])|\n+/).map((s) => s.trim()).filter(Boolean)
}

/**
 * @param {string} text  title, description and body of an evergreen article
 * @returns {string[]} issue messages, empty if clean
 */
export function checkReleaseTimes(text) {
  const issues = []
  for (const s of sentences(text)) {
    if (!/\bIST\b/.test(s)) continue
    const times = istTimes(s)
    const named = EVENTS.filter((e) => e.cue.test(s) && !e.skip?.test(s))
    const covered = named.filter((e) => e.summerWinter.every((t) => times.includes(t)))
    // Times already explained by a correctly stated event don't count against another.
    const spoken = new Set(covered.flatMap((e) => e.summerWinter))
    for (const e of named) {
      // In a sentence about MCX, 11:30 PM / 11:55 PM is the close, not the other event.
      const own = times.filter((t) => !spoken.has(t) && e.window(t) &&
        (e.isMcxClose || !(/\bMCX\b/.test(s) && MCX_CLOSE.includes(t))))
      if (covered.includes(e) || !own.length || rightForNamedSeason(s, e, times)) continue
      const [summer, winter] = e.summerWinter.map(label)
      issues.push(`TIME: ${e.name} needs both ${summer} and ${winter} IST — "${s.slice(0, 160)}"`)
    }
  }
  return issues
}
