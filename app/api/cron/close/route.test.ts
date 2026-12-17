import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextResponse } from 'next/server'

const dispatchWorkflow = vi.fn()
vi.mock('@/lib/githubDispatch', () => ({
  dispatchWorkflow: (...a: unknown[]) => dispatchWorkflow(...a),
}))

import { GET } from './route'

const req = () => new Request('https://bhaavbrief.in/api/cron/close', {
  headers: { authorization: 'Bearer cron' },
})

beforeEach(() => vi.clearAllMocks())

describe('/api/cron/close (Phase 3: dry run)', () => {
  it('dispatches the dry-run workflow through the shared helper', async () => {
    dispatchWorkflow.mockResolvedValue(NextResponse.json({ ok: true }))
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(dispatchWorkflow).toHaveBeenCalledWith(expect.any(Request), 'close-dryrun.yml', 'close')
  })

  it('does NOT start the publishing close workflow until Phase 4 changes this on purpose', async () => {
    dispatchWorkflow.mockResolvedValue(NextResponse.json({ ok: true }))
    await GET(req())
    const workflows = dispatchWorkflow.mock.calls.map((c) => c[1])
    expect(workflows).not.toContain('evening-close-brief.yml')
  })

  it('returns whatever the helper returns, including a rejected bearer token', async () => {
    dispatchWorkflow.mockResolvedValue(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }))
    const res = await GET(req())
    expect(res.status).toBe(401)
  })

  it('returns a failed dispatch as-is, with no email (a shadow job never alerts)', async () => {
    dispatchWorkflow.mockResolvedValue(NextResponse.json({ error: 'dispatch failed', status: 401 }, { status: 502 }))
    const res = await GET(req())
    expect(res.status).toBe(502)
  })
})
