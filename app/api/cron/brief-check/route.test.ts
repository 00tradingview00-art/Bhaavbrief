import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextResponse } from 'next/server'

const dispatchWorkflow = vi.fn()
vi.mock('@/lib/githubDispatch', async () => {
  const actual = await vi.importActual<typeof import('@/lib/githubDispatch')>('@/lib/githubDispatch')
  return { ...actual, dispatchWorkflow: (...a: unknown[]) => dispatchWorkflow(...a) }
})

const sendOwnerAlert = vi.fn()
vi.mock('@/lib/ownerAlert', () => ({ sendOwnerAlert: (...a: unknown[]) => sendOwnerAlert(...a) }))

const fetchMock = vi.fn()

import { GET } from './route'

const authed = () => new Request('https://bhaavbrief.in/api/cron/brief-check', { headers: { authorization: 'Bearer cron' } })
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

// GitHub answers for the two reads the route makes.
function github({ commits = [] as unknown[], runs = [] as unknown[], commitsStatus = 200 } = {}) {
  fetchMock.mockImplementation(async (url: string) =>
    url.includes('/commits') ? json(commitsStatus === 200 ? commits : { message: 'x' }, commitsStatus) : json({ workflow_runs: runs }))
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = 'cron'
  process.env.GH_PAT = 'pat'
  vi.stubGlobal('fetch', fetchMock)
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-17T04:30:00Z')) // Thu 10:00 IST, a trading day
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  dispatchWorkflow.mockResolvedValue(NextResponse.json({ ok: true }))
  sendOwnerAlert.mockResolvedValue(true)
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('/api/cron/brief-check', () => {
  it('refuses a caller without the cron secret and reads nothing', async () => {
    const res = await GET(new Request('https://bhaavbrief.in/api/cron/brief-check'))
    expect(res.status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(dispatchWorkflow).not.toHaveBeenCalled()
  })

  it('does nothing on a weekend', async () => {
    vi.setSystemTime(new Date('2026-12-19T04:30:00Z')) // Saturday
    const body = await (await GET(authed())).json()
    expect(body.skipped).toBe('not a trading day')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(dispatchWorkflow).not.toHaveBeenCalled()
  })

  it('does nothing before 9:45 AM IST', async () => {
    vi.setSystemTime(new Date('2026-12-17T04:00:00Z')) // 09:30 IST
    const body = await (await GET(authed())).json()
    expect(body.skipped).toBe('too early')
    expect(dispatchWorkflow).not.toHaveBeenCalled()
  })

  it('a normal day: the brief is there, so it does nothing and sends nothing', async () => {
    github({ commits: [{ commit: { message: 'Brief #169 — 17 Dec 2026' } }] })
    const body = await (await GET(authed())).json()
    expect(body.skipped).toBe('brief already published today')
    expect(dispatchWorkflow).not.toHaveBeenCalled()
    expect(sendOwnerAlert).not.toHaveBeenCalled()
  })

  it('does nothing while a generate-brief run is still queued or running', async () => {
    github({ runs: [{ status: 'in_progress', created_at: '2026-12-17T04:20:00Z' }] })
    const body = await (await GET(authed())).json()
    expect(body.skipped).toMatch(/already queued or in progress/)
    expect(dispatchWorkflow).not.toHaveBeenCalled()
    expect(sendOwnerAlert).not.toHaveBeenCalled()
  })

  it('no brief and nothing running: dispatches once and emails the owner', async () => {
    github({ runs: [{ status: 'completed', created_at: '2026-12-17T04:00:30Z' }] })
    const res = await GET(authed())
    expect(res.status).toBe(200)
    expect(dispatchWorkflow).toHaveBeenCalledTimes(1)
    expect(dispatchWorkflow).toHaveBeenCalledWith(expect.any(Request), 'generate-brief.yml', 'brief-check')
    expect(sendOwnerAlert).toHaveBeenCalledTimes(1)
    expect(sendOwnerAlert.mock.calls[0][0]).toMatch(/started a recovery run/)
    expect(sendOwnerAlert.mock.calls[0][1]).toContain('kite-morning-auth.js')
  })

  it('an evening-close commit does not stop the recovery', async () => {
    github({ commits: [{ commit: { message: 'MCX Close Brief — 2026-12-17' } }] })
    await GET(authed())
    expect(dispatchWorkflow).toHaveBeenCalledTimes(1)
  })

  it('if the dispatch itself fails it says so loudly and still returns the failure', async () => {
    github()
    dispatchWorkflow.mockResolvedValue(NextResponse.json({ error: 'dispatch failed' }, { status: 502 }))
    const res = await GET(authed())
    expect(res.status).toBe(502)
    expect(sendOwnerAlert.mock.calls[0][0]).toMatch(/ACTION REQUIRED/)
  })

  it('fails open when GitHub cannot be read: dispatches and tells the owner why', async () => {
    github({ commitsStatus: 401 })
    const res = await GET(authed())
    expect(res.status).toBe(200)
    expect(dispatchWorkflow).toHaveBeenCalledTimes(1)
    expect(sendOwnerAlert.mock.calls[0][1]).toContain('could not be read')
  })

  it('with GH_PAT missing it still reaches the dispatch helper, which reports the 500', async () => {
    delete process.env.GH_PAT
    dispatchWorkflow.mockResolvedValue(NextResponse.json({ error: 'GH_PAT not configured' }, { status: 500 }))
    const res = await GET(authed())
    expect(fetchMock).not.toHaveBeenCalled()
    expect(res.status).toBe(500)
    expect(sendOwnerAlert.mock.calls[0][0]).toMatch(/ACTION REQUIRED/)
  })
})
