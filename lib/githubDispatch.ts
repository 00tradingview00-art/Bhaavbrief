import { NextResponse } from 'next/server'

// Shared handler for the /api/cron/* routes that start a GitHub Actions
// workflow via workflow_dispatch. GitHub's own `schedule:` trigger can
// silently skip scheduled runs under load (confirmed live, repeatedly, for
// several of this repo's workflows — see the "Phase 7" scheduling review),
// so an external timer (cron-job.org) calls these routes on each workflow's
// own cadence instead, with `Authorization: Bearer <CRON_SECRET>`. For most
// workflows the native `schedule:` trigger stays as a backup. generate-brief.yml
// is the exception: its native schedule arrives hours late, so its route
// (/api/cron/brief) is the trigger that actually publishes the morning brief.
export const GITHUB_REPO = '00tradingview00-art/Bhaavbrief'
const REPO = GITHUB_REPO

// The shared bearer check for every /api/cron/* route (Vercel sends
// `Authorization: Bearer $CRON_SECRET` itself when CRON_SECRET is set).
export function cronAuthorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET
  return !!secret && req.headers.get('authorization') === `Bearer ${secret}`
}

export function githubHeaders(pat: string): Record<string, string> {
  return {
    Authorization:          `Bearer ${pat}`,
    Accept:                 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  }
}

export async function dispatchWorkflow(req: Request, workflow: string, tag: string, inputs?: Record<string, string>): Promise<NextResponse> {
  if (!cronAuthorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const pat = process.env.GH_PAT
  if (!pat) {
    console.error(`[cron/${tag}] GH_PAT not set`)
    return NextResponse.json({ error: 'GH_PAT not configured' }, { status: 500 })
  }

  const res = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${workflow}/dispatches`, {
    method: 'POST',
    headers: { ...githubHeaders(pat), 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref: 'main', ...(inputs && { inputs }) }),
  })

  if (!res.ok) {
    console.error(`[cron/${tag}] GitHub dispatch failed:`, res.status, await res.text())
    return NextResponse.json({ error: 'dispatch failed', status: res.status }, { status: 502 })
  }

  const triggeredAt = new Date().toISOString()
  console.log(`[cron/${tag}] ${workflow} dispatched at`, triggeredAt)
  return NextResponse.json({ ok: true, triggeredAt })
}
