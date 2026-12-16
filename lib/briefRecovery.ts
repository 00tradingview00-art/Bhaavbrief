// Check-before-act logic for /api/cron/brief-check, the 10:00 AM IST second
// look at the morning brief. It must act at most when all of these hold, and
// stay silent otherwise:
//   - it is a trading day,
//   - no morning brief has been committed since 06:00 IST today, and
//   - no generate-brief.yml run is already queued or in progress.
// "Already queued or in progress" is what keeps this from doubling up with the
// 9:30 trigger, a late Kite login (kite-morning-auth.js dispatches the brief
// itself) or a one-retry run that is still working; generate-brief.yml also
// queues rather than cancels (concurrency group), so a duplicate would be
// harmless, but there is no reason to make one.

import { GITHUB_REPO, githubHeaders } from '@/lib/githubDispatch'

// A run that has been queued or in progress for longer than this is treated as
// stuck rather than as work still coming: it must not block the recovery.
export const ACTIVE_RUN_MAX_AGE_MS = 60 * 60 * 1000

// The morning-brief window opens at 07:00 IST and generate-brief.js refuses to
// write before it. Counting commits from 06:00 IST on keeps a late-night
// evening-close or catch-up commit (seen at 00:04 IST on 11 Dec) from
// masquerading as today's morning brief.
export function morningBriefSince(todayIST: string): string {
  return `${todayIST}T00:30:00Z` // 06:00 IST == 00:30 UTC, the same calendar date
}

export interface BriefState {
  briefPublishedToday: boolean
  activeRun: boolean
}

interface CommitLike { commit?: { message?: string } }
interface RunLike { status?: string | null; created_at?: string }

// The morning brief's commit message is "Brief #NNN — DD Mon YYYY"
// (generate-brief.yml). The evening close commits "MCX Close Brief — ...",
// which must not count.
export function summarizeBriefState(commits: CommitLike[], runs: RunLike[], now: Date): BriefState {
  const briefPublishedToday = commits.some(c => /^Brief #\d+/.test(c.commit?.message ?? ''))
  const activeRun = runs.some(r => {
    if (!r.status || r.status === 'completed') return false
    const created = r.created_at ? Date.parse(r.created_at) : NaN
    return Number.isFinite(created) && now.getTime() - created < ACTIVE_RUN_MAX_AGE_MS
  })
  return { briefPublishedToday, activeRun }
}

export async function readBriefState(pat: string, todayIST: string, now: Date): Promise<BriefState> {
  const base = `https://api.github.com/repos/${GITHUB_REPO}`
  const since = encodeURIComponent(morningBriefSince(todayIST))
  const [commitsRes, runsRes] = await Promise.all([
    fetch(`${base}/commits?path=content/briefs&since=${since}&per_page=30`, { headers: githubHeaders(pat), cache: 'no-store' }),
    fetch(`${base}/actions/workflows/generate-brief.yml/runs?per_page=10`, { headers: githubHeaders(pat), cache: 'no-store' }),
  ])
  if (!commitsRes.ok) throw new Error(`commits ${commitsRes.status}`)
  if (!runsRes.ok) throw new Error(`runs ${runsRes.status}`)
  const commits = await commitsRes.json()
  const runs = (await runsRes.json())?.workflow_runs
  if (!Array.isArray(commits) || !Array.isArray(runs)) throw new Error('unexpected GitHub response shape')
  return summarizeBriefState(commits, runs, now)
}

export type RecoveryDecision =
  | { act: false; reason: string }
  | { act: true; readFailed: boolean }

// `state` is null when GitHub could not be read. That fails open: starting a
// run that turns out to be unnecessary is harmless (same-day dedupe in the
// generator, queued not cancelled), whereas not starting one loses the brief.
export function decideBriefRecovery(state: BriefState | null): RecoveryDecision {
  if (state === null) return { act: true, readFailed: true }
  if (state.briefPublishedToday) return { act: false, reason: 'brief already published today' }
  if (state.activeRun) return { act: false, reason: 'a generate-brief run is already queued or in progress' }
  return { act: true, readFailed: false }
}
