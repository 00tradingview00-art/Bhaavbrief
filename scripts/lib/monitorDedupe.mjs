// Decides whether a failing synthetic-monitor / post-deploy-smoke run needs a
// NEW comment on the open incident issue, or whether the same failures were
// already reported recently. Every comment on that issue emails the repo
// owner, so repeating a known failure is pure noise.
//
// Why this exists (18 Dec 2026): the first version compared only the LAST
// comment's signature. The failing set flaps between a few shapes (calendar
// only / engine + calendar / snapshot), so each run differed from the one
// before it and issue #2171 got about 7 emails a day for a handful of
// long-running causes. This version asks a different question: has every
// failing check already been reported in the last `windowHours`? If so, stay
// quiet. A check that is still failing is re-reported once per window, so a
// long outage is a daily reminder, not silence.
//
// Used by scripts/monitor-dedupe.mjs, which both synthetic-monitor.yml and
// post-deploy-smoke.yml call. The marker format is unchanged
// (`<!-- monitor-signature: a | b -->`), so comments written by the earlier
// version are understood.

export const DEFAULT_WINDOW_HOURS = 24
const MARKER = /monitor-signature: (.*?) -->/
const SEPARATOR = ' | '

/** One name per failing check: text before " — ", numbers masked, unique, sorted. */
export function failingCheckNames(report) {
  const issues = Array.isArray(report?.issues) ? report.issues : []
  const names = issues
    .filter((s) => typeof s === 'string')
    .map((s) => s.split(' — ')[0].replace(/[0-9]+(\.[0-9]+)?/g, '#'))
  return [...new Set(names)].sort()
}

export function signatureOf(report) {
  return failingCheckNames(report).join(SEPARATOR)
}

/** Check names carried by a comment body, or null when it has no marker. */
export function namesFromComment(body) {
  if (typeof body !== 'string') return null
  const m = body.match(MARKER)
  if (!m) return null
  const sig = m[1].trim()
  return sig ? sig.split(SEPARATOR) : []
}

/**
 * @param {{report: object, comments: Array<{body?: string, createdAt?: string}>,
 *          now?: number, windowHours?: number}} args
 * @returns {boolean} true when this run should NOT comment.
 */
export function shouldSuppress({ report, comments, now = Date.now(), windowHours = DEFAULT_WINDOW_HOURS }) {
  const current = failingCheckNames(report)
  // Nothing identifiable to compare: comment, as before. Failing loud is the
  // safe direction for an alert.
  if (current.length === 0) return false

  const cutoff = now - windowHours * 3600 * 1000
  const reported = new Set()
  for (const c of Array.isArray(comments) ? comments : []) {
    const at = Date.parse(c?.createdAt ?? '')
    if (!Number.isFinite(at) || at < cutoff || at > now) continue
    for (const name of namesFromComment(c?.body) ?? []) reported.add(name)
  }
  return current.every((name) => reported.has(name))
}
