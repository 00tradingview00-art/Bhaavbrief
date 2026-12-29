/**
 * scripts/lib/feedCheck.mjs — the last check on a feed post before it is
 * published. It reads the finished text, not the code that wrote it, so a
 * mistake in the writer (or a different writer later) is still caught.
 *
 * A post may only use numbers from its own facts. It may not claim a record,
 * name an event that our calendar did not give it, state a cause, forecast, or
 * tell a reader what to do.
 */

const plain = text => text.replace(/\]\([^)]*\)/g, ']').replace(/[*_[\]]/g, '')

// Matches at the precision the text prints: "3.6%" fits 3.59, "3.59%" does not fit 3.61.
function fits(printed, values) {
  const n = Number(printed.replace(/,/g, ''))
  const decimals = printed.split('.')[1]?.length ?? 0
  return values.some(v => Math.abs(Math.abs(v) - n) <= 0.5 * 10 ** -decimals + 1e-9)
}

const NUM = '\\d[\\d,]*(?:\\.\\d+)?'

function istNumbers(date) {
  const p = new Date(date.getTime() + 5.5 * 3600_000)
  return [p.getUTCDate(), p.getUTCHours() % 12 || 12, p.getUTCMinutes(), p.getUTCFullYear()]
}

function checkNumbers(text, f) {
  const issues = []
  const pcts = [f.pct, f.world.pct, f.rupee.pct, f.worldInRupeesPct]
  const rupees = [f.price, f.prevClose, f.change, f.perLot, f.rupee.price]
  const dates = [f.at, new Date(`${f.expiry}T12:00:00+05:30`), ...f.calendar.dueToday.map(e => e.at), ...f.calendar.next.map(e => e.at)]
  const others = [
    f.gapPts, f.rank?.sessions, f.rank?.bigger, ...dates.flatMap(istNumbers),
    ...[f.lotName, f.perWord].flatMap(s => (s.match(/\d[\d,]*/g) ?? []).map(n => Number(n.replace(/,/g, '')))),
  ].filter(n => n != null)

  let rest = text
  const take = (regex, values, kind) => {
    rest = rest.replace(regex, (whole, n) => {
      if (!fits(n, values)) issues.push(`NUMBER: ${kind} "${whole.trim()}" is not in the checked facts.`)
      return ' '
    })
  }
  for (const [word, sign] of [['up', 1], ['down', -1]]) {
    take(new RegExp(`\\b${word} (${NUM})\\s?%`, 'gi'), pcts.filter(p => Math.sign(p) === sign), 'the move')
  }
  take(new RegExp(`(${NUM})\\s?%`, 'g'), pcts, 'the percentage')
  take(new RegExp(`(?:₹|Rs\\.?\\s?)(${NUM})`, 'g'), rupees, 'the rupee price')
  take(new RegExp(`\\$(${NUM})`, 'g'), [f.world.price], 'the dollar price')
  take(new RegExp(`(${NUM})`, 'g'), others, 'the number')
  return issues
}

const BANNED = [
  ['RECORD', /\b(?:records?|all[- ]time|life(?:time)? high|historic(?:al(?:ly)?)?|unprecedented|highest|lowest|largest|biggest|steepest|sharpest|worst|best|multi-(?:week|month|year)|(?:week|month|year)(?:-|\s)?(?:high|low)s?)\b/gi],
  ['CAUSE', /\b(?:because|due to|driven by|led by|triggered|sparked|fuell?ed|amid|on the back of|thanks to|in response to|as (?:traders|investors|markets?|demand|supply)|on (?:fears?|hopes?|demand|supply|worries|concerns?))\b/gi],
  ['FORECAST', /\b(?:will|likely|expected to|set to|poised|could|(?<!\d )may|might|should|target|outlook)\b/gi],
  ['ADVICE', /\b(?:buy|sell|hold|accumulate|avoid|exit|enter|stop[- ]loss|book profits?|go (?:long|short)|support|resistance)\b/gi],
]

// Releases, institutions and news a post can only name if its calendar facts do.
const EVENTS = /\b(?:EIA|API|OPEC\+?|JMMC|Fed|Federal Reserve|FOMC|RBI|SEBI|ECB|PBoC|CPI|WPI|PCE|GDP|PMI|payrolls?|NFP|Jackson Hole|Baker Hughes|NOAA|budget|tariffs?|sanctions?|war|ceasefire|strikes?|attacks?|Hormuz|Red Sea|Iran|Israel|Russia|Ukraine|China|Diwali|Dhanteras|inventor(?:y|ies)|storage|stockpiles?|weather|winter|summer)\b/gi

function checkWords(text, f) {
  // Names of releases our calendar supplied are allowed, wherever they appear in full.
  let rest = text
  for (const e of [...f.calendar.dueToday, ...f.calendar.next]) rest = rest.replaceAll(e.name, ' ')
  const issues = []
  for (const [kind, regex] of BANNED) {
    for (const word of new Set(rest.match(regex) ?? [])) issues.push(`${kind}: "${word}" is not allowed in an alert.`)
  }
  for (const word of new Set(rest.match(EVENTS) ?? [])) issues.push(`EVENT: "${word}" is not in the calendar for this alert.`)
  return issues
}

/** Everything wrong with a finished post. An empty list means it may be published. */
export function checkPost(mdx, facts) {
  const [, head, body] = mdx.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/) ?? []
  if (!body?.trim()) return ['FORMAT: the post has no front matter or no text.']
  const field = name => head.match(new RegExp(`^${name}:\\s*"(.*)"$`, 'm'))?.[1]
  const [title, description] = [field('title'), field('description')]
  if (!title || !description) return ['FORMAT: the post has no title or description.']
  const text = plain([title, description, body].join('\n'))
  const issues = [...checkNumbers(text, facts), ...checkWords(text, facts)]
  if (!title.includes(facts.name)) issues.push(`FORMAT: the title does not name ${facts.name}.`)
  if (Number(head.match(/^priceAtPublish:\s*([\d.]+)$/m)?.[1]) !== facts.price) issues.push('NUMBER: priceAtPublish is not the checked price.')
  return issues
}
