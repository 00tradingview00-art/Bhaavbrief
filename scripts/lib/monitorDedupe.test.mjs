import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import {
  failingCheckNames,
  signatureOf,
  namesFromComment,
  shouldSuppress,
} from './monitorDedupe.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..')
const CAL = 'M-08: /api/health check "calendar" failing — no 2027 holidays in market-holidays.json'
const ENG = 'M-08: /api/health check "engine" failing — {"ok":false,"ageMinutes":672}'
const SNAP = 'M-08: /api/health check "snapshot" failing — {"ok":false,"ageMinutes":374}'

const report = (...issues) => ({ issues })
const marked = (rep, createdAt) => ({ createdAt, body: `text\n\n<!-- monitor-signature: ${signatureOf(rep)} -->` })

describe('failingCheckNames', () => {
  it('keeps the part before the dash, masks numbers (the check id too, as the earlier version did), de-duplicates and sorts', () => {
    const names = failingCheckNames(report(
      'M-09: MCX_SILVER live/snapshot parity diverges 1.49% (tolerance 1%) — live=150402',
      'M-09: MCX_SILVER live/snapshot parity diverges 2.10% (tolerance 1%) — live=1',
      CAL,
    ))
    expect(names).toEqual([
      'M-#: /api/health check "calendar" failing',
      'M-#: MCX_SILVER live/snapshot parity diverges #% (tolerance #%)',
    ])
  })

  it('returns [] for a report with no issues or the wrong shape', () => {
    expect(failingCheckNames({})).toEqual([])
    expect(failingCheckNames(null)).toEqual([])
    expect(failingCheckNames({ issues: [1, null] })).toEqual([])
  })
})

describe('namesFromComment', () => {
  it('reads the marker written by signatureOf', () => {
    const rep = report(CAL, ENG)
    expect(namesFromComment(marked(rep, 'x').body)).toEqual(failingCheckNames(rep))
  })
  it('is null without a marker', () => {
    expect(namesFromComment('All checks passed')).toBeNull()
    expect(namesFromComment(undefined)).toBeNull()
  })
})

describe('shouldSuppress', () => {
  const now = Date.parse('2026-12-18T10:00:00Z')
  const hoursAgo = (h) => new Date(now - h * 3600 * 1000).toISOString()

  it('comments when nothing was reported before', () => {
    expect(shouldSuppress({ report: report(CAL), comments: [], now })).toBe(false)
  })

  it('stays quiet when every failing check was reported inside the window', () => {
    const comments = [marked(report(CAL, ENG), hoursAgo(3))]
    expect(shouldSuppress({ report: report(CAL), comments, now })).toBe(true)
    expect(shouldSuppress({ report: report(ENG, CAL), comments, now })).toBe(true)
  })

  it('comments when any failing check is new', () => {
    const comments = [marked(report(CAL), hoursAgo(3))]
    expect(shouldSuppress({ report: report(CAL, SNAP), comments, now })).toBe(false)
  })

  it('reminds again once the earlier report is older than the window', () => {
    const comments = [marked(report(CAL), hoursAgo(25))]
    expect(shouldSuppress({ report: report(CAL), comments, now })).toBe(false)
    expect(shouldSuppress({ report: report(CAL), comments, now, windowHours: 48 })).toBe(true)
  })

  it('remembers a check across other comments in between (the flapping case)', () => {
    const comments = [
      marked(report(CAL), hoursAgo(6)),
      marked(report(SNAP), hoursAgo(4)),
      marked(report(ENG), hoursAgo(2)),
    ]
    expect(shouldSuppress({ report: report(CAL), comments, now })).toBe(true)
    expect(shouldSuppress({ report: report(SNAP), comments, now })).toBe(true)
  })

  it('ignores comments with no marker, a bad date, or a date in the future', () => {
    const comments = [
      { createdAt: hoursAgo(1), body: 'All checks passed — closing as recovered.' },
      { createdAt: 'not a date', body: marked(report(CAL), 'x').body },
      { createdAt: new Date(now + 3600 * 1000).toISOString(), body: marked(report(CAL), 'x').body },
    ]
    expect(shouldSuppress({ report: report(CAL), comments, now })).toBe(false)
  })

  it('never suppresses a run that has no identifiable failing check', () => {
    const comments = [marked(report(CAL), hoursAgo(1))]
    expect(shouldSuppress({ report: report(), comments, now })).toBe(false)
    expect(shouldSuppress({ report: {}, comments, now })).toBe(false)
  })

  it('tolerates a missing or malformed comments list', () => {
    expect(shouldSuppress({ report: report(CAL), comments: undefined, now })).toBe(false)
    expect(shouldSuppress({ report: report(CAL), comments: 'x', now })).toBe(false)
  })

  it('replays 17-18 Dec 2026 on issue #2171: 12 runs, 4 comments instead of 12', () => {
    const A = report(CAL)
    const B = report(ENG, CAL)
    const C = report(SNAP)
    const runs = [
      ['2026-12-17T04:03:00Z', B], ['2026-12-17T07:00:00Z', C], ['2026-12-17T09:54:00Z', C],
      ['2026-12-17T10:08:00Z', A], ['2026-12-17T14:59:00Z', C], ['2026-12-17T16:48:00Z', A],
      ['2026-12-18T03:59:00Z', C], ['2026-12-18T04:02:00Z', B], ['2026-12-18T06:20:00Z', C],
      ['2026-12-18T10:52:00Z', A], ['2026-12-18T13:40:00Z', C], ['2026-12-18T16:33:00Z', A],
    ]
    const comments = []
    const posted = []
    for (const [at, rep] of runs) {
      if (!shouldSuppress({ report: rep, comments, now: Date.parse(at) })) {
        comments.push(marked(rep, at))
        posted.push(at)
      }
    }
    expect(posted).toEqual([
      '2026-12-17T04:03:00Z', '2026-12-17T07:00:00Z', '2026-12-18T10:52:00Z', '2026-12-18T13:40:00Z',
    ])
  })
})

describe('workflow wiring', () => {
  for (const file of ['synthetic-monitor.yml', 'post-deploy-smoke.yml']) {
    it(`${file} uses the shared helper and still gates the comment on it`, () => {
      const yml = fs.readFileSync(path.join(ROOT, '.github/workflows', file), 'utf8')
      expect(yml).toContain('node scripts/monitor-dedupe.mjs')
      expect(yml).toMatch(/steps\.repeat\.outputs\.unchanged != 'true'/)
      // The old last-comment-only comparison must not come back alongside it.
      expect(yml).not.toContain("--jq '[.comments[] | select(.body | contains(\"monitor-signature:\"))] | last")
    })
  }
})
