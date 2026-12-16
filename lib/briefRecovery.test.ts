import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  ACTIVE_RUN_MAX_AGE_MS, morningBriefSince, summarizeBriefState, decideBriefRecovery, readBriefState,
} from './briefRecovery'

const NOW = new Date('2026-12-17T04:30:00Z') // Thu 10:00 IST

const morningCommit = { commit: { message: 'Brief #169 — 17 Dec 2026' } }
const closeCommit   = { commit: { message: 'MCX Close Brief — 2026-12-16' } }
const run = (status: string, minutesAgo: number) => ({
  status, created_at: new Date(NOW.getTime() - minutesAgo * 60_000).toISOString(),
})

describe('morningBriefSince', () => {
  it('is 06:00 IST on the given IST date, expressed in UTC', () => {
    expect(morningBriefSince('2026-12-17')).toBe('2026-12-17T00:30:00Z')
    expect(new Date(morningBriefSince('2026-12-17')).getTime() + 5.5 * 3600_000)
      .toBe(new Date('2026-12-17T06:00:00Z').getTime())
  })
})

describe('summarizeBriefState', () => {
  it('counts a "Brief #N" commit as the morning brief', () => {
    expect(summarizeBriefState([morningCommit], [], NOW).briefPublishedToday).toBe(true)
  })

  it('does not count the evening close or an empty list', () => {
    expect(summarizeBriefState([closeCommit], [], NOW).briefPublishedToday).toBe(false)
    expect(summarizeBriefState([], [], NOW).briefPublishedToday).toBe(false)
  })

  it('does not count a chore commit that merely mentions a brief', () => {
    const chore = { commit: { message: 'chore: snapshot 04:01 UTC (no new brief)' } }
    expect(summarizeBriefState([chore], [], NOW).briefPublishedToday).toBe(false)
  })

  it('treats queued, in_progress and waiting runs as active, but not completed ones', () => {
    for (const s of ['queued', 'in_progress', 'waiting', 'pending', 'requested']) {
      expect(summarizeBriefState([], [run(s, 5)], NOW).activeRun).toBe(true)
    }
    expect(summarizeBriefState([], [run('completed', 5)], NOW).activeRun).toBe(false)
  })

  it('ignores a run stuck longer than the age limit so it cannot block recovery', () => {
    expect(summarizeBriefState([], [run('queued', 59)], NOW).activeRun).toBe(true)
    expect(summarizeBriefState([], [run('queued', ACTIVE_RUN_MAX_AGE_MS / 60_000 + 1)], NOW).activeRun).toBe(false)
  })

  it('ignores runs with no usable timestamp', () => {
    expect(summarizeBriefState([], [{ status: 'queued' }], NOW).activeRun).toBe(false)
  })
})

describe('decideBriefRecovery', () => {
  it('acts when there is no brief and nothing running', () => {
    expect(decideBriefRecovery({ briefPublishedToday: false, activeRun: false })).toEqual({ act: true, readFailed: false })
  })
  it('stays out when the brief is published', () => {
    expect(decideBriefRecovery({ briefPublishedToday: true, activeRun: false })).toMatchObject({ act: false })
  })
  it('stays out when a run is already working, even with no brief yet', () => {
    expect(decideBriefRecovery({ briefPublishedToday: false, activeRun: true })).toMatchObject({ act: false })
  })
  it('a published brief wins over an active run', () => {
    expect(decideBriefRecovery({ briefPublishedToday: true, activeRun: true })).toMatchObject({ act: false })
  })
  it('fails open when GitHub could not be read', () => {
    expect(decideBriefRecovery(null)).toEqual({ act: true, readFailed: true })
  })
})

describe('readBriefState', () => {
  const fetchMock = vi.fn()
  beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock) })
  afterEach(() => vi.unstubAllGlobals())

  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

  it('asks GitHub for brief commits since 06:00 IST and the latest generate-brief runs', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('/commits') ? json([morningCommit]) : json({ workflow_runs: [] }))
    const state = await readBriefState('pat', '2026-12-17', NOW)
    expect(state).toEqual({ briefPublishedToday: true, activeRun: false })
    const urls = fetchMock.mock.calls.map(c => c[0] as string)
    expect(urls.find(u => u.includes('/commits'))).toContain('path=content/briefs')
    expect(urls.find(u => u.includes('/commits'))).toContain(`since=${encodeURIComponent('2026-12-17T00:30:00Z')}`)
    expect(urls.find(u => u.includes('/runs'))).toContain('/actions/workflows/generate-brief.yml/runs')
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer pat')
  })

  it('throws on a GitHub error so the caller can fail open', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('/commits') ? json({ message: 'bad credentials' }, 401) : json({ workflow_runs: [] }))
    await expect(readBriefState('pat', '2026-12-17', NOW)).rejects.toThrow('commits 401')
  })

  it('throws on an unexpected response shape', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes('/commits') ? json({ not: 'an array' }) : json({ workflow_runs: [] }))
    await expect(readBriefState('pat', '2026-12-17', NOW)).rejects.toThrow('unexpected')
  })
})
