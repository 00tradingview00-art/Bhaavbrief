import { describe, it, expect, vi } from 'vitest'
import { sendCampaignOnce } from './brevoCampaign.mjs'

const NAME = 'BhaavBrief E174 — Test'
const json = (body, status = 200) => new Response(JSON.stringify(body), { status })
const html = (status = 502) => new Response('<!DOCTYPE html><p>Bad gateway</p>', { status })
const sentOk = () => new Response(null, { status: 204 })

/** Replies in order; records "METHOD /path" for each call. */
function setup(replies) {
  const calls = []
  const fetchImpl = vi.fn(async (url, { method }) => {
    calls.push(`${method} ${new URL(url).pathname.replace('/v3', '')}`)
    const next = replies.shift()
    if (!next) throw new Error('unexpected extra call')
    if (next instanceof Error) throw next
    return next
  })
  const sleep = vi.fn(async () => {})
  const run = () => sendCampaignOnce({ name: NAME }, { apiKey: 'test', fetchImpl, sleep, log: () => {} })
  return { calls, sleep, run }
}
const count = (calls, call) => calls.filter(c => c === call).length

describe('sendCampaignOnce', () => {
  it('creates and sends without retrying when Brevo is healthy', async () => {
    const { run, sleep, calls } = setup([json({ campaigns: [] }), json({ id: 7 }, 201), sentOk()])
    expect(await run()).toBe(7)
    expect(sleep).not.toHaveBeenCalled()
    expect(calls).toEqual(['GET /emailCampaigns', 'POST /emailCampaigns', 'POST /emailCampaigns/7/sendNow'])
  })

  it('recovers when the create call gets an HTML page (24 Dec 2026)', async () => {
    const { run, sleep } = setup([
      json({ campaigns: [] }), html(),
      json({ campaigns: [] }), json({ id: 7 }, 201), sentOk(),
    ])
    expect(await run()).toBe(7)
    expect(sleep).toHaveBeenCalledTimes(1)
  })

  it('does not create a second campaign when the first create worked despite a bad reply', async () => {
    const { run, calls } = setup([
      json({ campaigns: [] }), html(200),
      json({ campaigns: [{ id: 7, name: NAME, status: 'draft' }] }), sentOk(),
    ])
    expect(await run()).toBe(7)
    expect(count(calls, 'POST /emailCampaigns')).toBe(1)
  })

  it('does not send twice when the send worked despite a bad reply', async () => {
    const { run, calls } = setup([
      json({ campaigns: [] }), json({ id: 7 }, 201), html(),
      json({ id: 7, name: NAME, status: 'queued' }),
    ])
    expect(await run()).toBe(7)
    expect(count(calls, 'POST /emailCampaigns/7/sendNow')).toBe(1)
  })

  it('skips a campaign that was already sent', async () => {
    const { run, calls } = setup([json({ campaigns: [{ id: 5, name: NAME, status: 'sent' }] })])
    expect(await run()).toBe(5)
    expect(calls).toHaveLength(1)
  })

  it('retries a network error', async () => {
    const { run } = setup([new Error('fetch failed'), json({ campaigns: [] }), json({ id: 7 }, 201), sentOk()])
    expect(await run()).toBe(7)
  })

  it('fails at once, without retrying, when Brevo rejects the campaign', async () => {
    const { run, sleep } = setup([json({ campaigns: [] }), json({ code: 'invalid_parameter' }, 400)])
    await expect(run()).rejects.toThrow('invalid_parameter')
    expect(sleep).not.toHaveBeenCalled()
  })

  it('still sends when the first lookup is refused outright', async () => {
    const { run } = setup([json({ code: 'bad_request' }, 400), json({ id: 7 }, 201), sentOk()])
    expect(await run()).toBe(7)
  })

  it('stops rather than risk a duplicate when the lookup is refused after a bad create reply', async () => {
    const { run, calls } = setup([json({ campaigns: [] }), html(), json({ code: 'bad_request' }, 400)])
    await expect(run()).rejects.toThrow('bad_request')
    expect(count(calls, 'POST /emailCampaigns')).toBe(1)
  })

  it('throws after four bad replies, so the workflow can alert', async () => {
    const { run, sleep } = setup([html(), html(), html(), html()])
    await expect(run()).rejects.toThrow('not JSON')
    expect(sleep).toHaveBeenCalledTimes(3)
  })
})
