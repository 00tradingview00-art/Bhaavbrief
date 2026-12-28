import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const redisCommand = vi.fn(async (...args: string[]) => (void args, null as unknown))
vi.mock('@/lib/redis', () => ({ redisCommand: (...a: string[]) => redisCommand(...a) }))

const dispatchWorkflow = vi.fn()
vi.mock('@/lib/githubDispatch', () => ({ dispatchWorkflow: (...a: unknown[]) => dispatchWorkflow(...a) }))

const getOptionsChain = vi.fn()
vi.mock('@/lib/options', () => ({
  getOptionsChain: (...a: unknown[]) => getOptionsChain(...a),
  MCX_INSTRUMENTS: { GOLD: { label: 'Gold' }, SILVER: { label: 'Silver' }, COPPER: { label: 'Copper' } },
}))
vi.mock('@/lib/terminalData', () => ({ CORE_INSTRUMENTS: ['GOLD', 'SILVER', 'COPPER'] }))

import { GET } from './route'

const authed = () => new Request('https://bhaavbrief.in/api/cron/iv-snapshot', {
  headers: { authorization: 'Bearer cron' },
})

function liveChain(iv: number) {
  return {
    futurePrice: 150000, ivix: iv, volPremium: 1, expiry: '2026-10-26', expiries: ['2026-10-26'],
    chain: [{ strike: 150000, isATM: true,
      CE: { tier: 'LIVE', iv, oi: 10, volume: 5 },
      PE: { tier: 'LIVE', iv, oi: 10, volume: 5 } }],
  }
}

const hsetCalls = () => redisCommand.mock.calls.filter(c => c[0] === 'hset' && String(c[1]).startsWith('iv-hist:GOLD'))

beforeEach(() => {
  vi.clearAllMocks()
  redisCommand.mockImplementation(async () => null)
  process.env.CRON_SECRET = 'cron'
  dispatchWorkflow.mockResolvedValue(new Response(null, { status: 200 }))
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('iv-snapshot session dating', () => {
  it('writes nothing on a weekend', async () => {
    vi.setSystemTime(new Date('2026-09-26T08:30:00Z')) // Sat 14:00 IST
    const body = await (await GET(authed())).json()
    expect(body.skipped).toBe('not a trading session')
    expect(getOptionsChain).not.toHaveBeenCalled()
    expect(hsetCalls()).toHaveLength(0)
  })

  it("files a post-midnight Friday run under Friday's date", async () => {
    vi.setSystemTime(new Date('2026-09-25T19:10:00Z')) // Sat 00:40 IST
    getOptionsChain.mockResolvedValue(liveChain(24))
    const body = await (await GET(authed())).json()
    expect(body.date).toBe('2026-09-25')
    expect(hsetCalls()[0]).toEqual(['hset', 'iv-hist:GOLD', '2026-09-25', '24'])
  })

  it("rolls to the next expiry on an option series' expiry session", async () => {
    vi.setSystemTime(new Date('2026-09-25T18:05:00Z')) // Fri 23:35 IST, GOLD Sep options expire today
    getOptionsChain.mockImplementation(async (_inst: string, expiry?: string) => ({
      ...liveChain(expiry === '2026-10-26' ? 24 : 1.17),
      expiry: expiry ?? '2026-09-25',
      expiries: ['2026-09-25', '2026-10-26'],
    }))
    await GET(authed())
    expect(getOptionsChain).toHaveBeenNthCalledWith(2, 'GOLD', '2026-10-26')
    expect(hsetCalls()[0]).toEqual(['hset', 'iv-hist:GOLD', '2026-09-25', '24'])
  })

  it('leaves a gap instead of storing an implausible reading', async () => {
    vi.setSystemTime(new Date('2026-09-23T18:05:00Z')) // Wed 23:35 IST
    getOptionsChain.mockResolvedValue(liveChain(1.17))
    const body = await (await GET(authed())).json()
    expect(hsetCalls()).toHaveLength(0)
    expect(String(body.results.GOLD)).toMatch(/^rejected: 1.17/)
  })

  it('carries forward a recent stored value when there is no futures price today', async () => {
    vi.setSystemTime(new Date('2026-09-25T18:05:00Z')) // Fri 23:35 IST
    getOptionsChain.mockResolvedValue({ ...liveChain(24), futurePrice: 0 })
    redisCommand.mockImplementation(async (cmd: string, key: string) => {
      if (cmd === 'hgetall' && key === 'iv-hist:GOLD') return ['2026-09-20', '22'] // 5 days old
      return null
    })
    const body = await (await GET(authed())).json()
    expect(hsetCalls()[0]).toEqual(['hset', 'iv-hist:GOLD', '2026-09-25', '22'])
    expect(String(body.results.GOLD)).toMatch(/^carried-forward: 22/)
  })

  it('refuses to carry forward a value older than the cap — leaves a gap instead', async () => {
    vi.setSystemTime(new Date('2026-09-25T18:05:00Z')) // Fri 23:35 IST
    getOptionsChain.mockResolvedValue({ ...liveChain(24), futurePrice: 0 })
    redisCommand.mockImplementation(async (cmd: string, key: string) => {
      if (cmd === 'hgetall' && key === 'iv-hist:GOLD') return ['2026-08-01', '22'] // 55 days old
      return null
    })
    const body = await (await GET(authed())).json()
    expect(hsetCalls()).toHaveLength(0)
    expect(String(body.results.GOLD)).toBe('skipped (no futures price, no prior history to carry forward)')
  })
})

describe('composite reading for the history file', () => {
  const reading = { date: '2026-09-25', ivix: '24', vol_premium: '1' }

  it('is handed to the save job even when Redis refuses everything', async () => {
    vi.setSystemTime(new Date('2026-09-25T19:10:00Z'))
    getOptionsChain.mockResolvedValue(liveChain(24))
    redisCommand.mockRejectedValue(new Error('max requests limit exceeded'))
    const body = await (await GET(authed())).json()
    expect(dispatchWorkflow).toHaveBeenCalledExactlyOnceWith(expect.any(Request), 'save-market-pulse.yml', 'iv-snapshot', reading)
    expect(body.results.COMPOSITE_FILE).toBe('save started')
  })

  it('is not saved when too few commodities have one', async () => {
    vi.setSystemTime(new Date('2026-09-25T19:10:00Z'))
    getOptionsChain.mockImplementation(async (i: string) => ({ ...liveChain(24), ivix: i === 'GOLD' ? 24 : null }))
    await GET(authed())
    expect(dispatchWorkflow).not.toHaveBeenCalled()
  })

  it('says so when the save job could not be started', async () => {
    vi.setSystemTime(new Date('2026-09-25T19:10:00Z'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    getOptionsChain.mockResolvedValue(liveChain(24))
    dispatchWorkflow.mockRejectedValue(new Error('timeout'))
    const body = await (await GET(authed())).json()
    expect(body.results.COMPOSITE_FILE).toBe('save NOT started')
  })
})
