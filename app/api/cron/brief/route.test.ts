import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextResponse } from 'next/server'

const dispatchWorkflow = vi.fn()
vi.mock('@/lib/githubDispatch', () => ({
  dispatchWorkflow: (...a: unknown[]) => dispatchWorkflow(...a),
}))

const sendOwnerAlert = vi.fn()
vi.mock('@/lib/ownerAlert', () => ({
  sendOwnerAlert: (...a: unknown[]) => sendOwnerAlert(...a),
}))

import { GET } from './route'

const req = () => new Request('https://bhaavbrief.in/api/cron/brief', {
  headers: { authorization: 'Bearer cron' },
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  sendOwnerAlert.mockResolvedValue(true)
})

describe('/api/cron/brief', () => {
  it('dispatches generate-brief.yml through the shared helper', async () => {
    dispatchWorkflow.mockResolvedValue(NextResponse.json({ ok: true }))
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(dispatchWorkflow).toHaveBeenCalledWith(expect.any(Request), 'generate-brief.yml', 'brief')
    expect(sendOwnerAlert).not.toHaveBeenCalled()
  })

  it('does not alert on a rejected bearer token', async () => {
    dispatchWorkflow.mockResolvedValue(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }))
    const res = await GET(req())
    expect(res.status).toBe(401)
    expect(sendOwnerAlert).not.toHaveBeenCalled()
  })

  it('alerts the owner and still returns the failure when GitHub rejects the dispatch', async () => {
    dispatchWorkflow.mockResolvedValue(NextResponse.json({ error: 'dispatch failed', status: 401 }, { status: 502 }))
    const res = await GET(req())
    expect(res.status).toBe(502)
    expect(sendOwnerAlert).toHaveBeenCalledTimes(1)
    expect(sendOwnerAlert.mock.calls[0][0]).toMatch(/9:30 AM brief trigger failed/)
    expect(sendOwnerAlert.mock.calls[0][1]).toMatch(/HTTP 502/)
  })

  it('alerts when GH_PAT is not configured', async () => {
    dispatchWorkflow.mockResolvedValue(NextResponse.json({ error: 'GH_PAT not configured' }, { status: 500 }))
    const res = await GET(req())
    expect(res.status).toBe(500)
    expect(sendOwnerAlert).toHaveBeenCalledTimes(1)
  })

  it('the failure response survives an alert that could not be sent', async () => {
    dispatchWorkflow.mockResolvedValue(NextResponse.json({ error: 'dispatch failed' }, { status: 502 }))
    sendOwnerAlert.mockResolvedValue(false)
    const res = await GET(req())
    expect(res.status).toBe(502)
  })
})
