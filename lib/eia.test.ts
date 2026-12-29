import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadEIA } from './eia'

// EIA's commercial crude levels, thousand barrels.
const row = (period: string, value: string, series = 'WCESTUS1') => ({ period, value, series })
const reply = (data: unknown[]) => vi.fn().mockResolvedValue(new Response(JSON.stringify({ response: { data } })))

describe('loadEIA', () => {
  beforeEach(() => {
    vi.stubEnv('EIA_API_KEY', 'test-placeholder')
    vi.useFakeTimers({ now: new Date('2026-12-17T16:00:00Z'), toFake: ['Date'] })
  })
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers() })

  it('reports commercial stocks', async () => {
    const fetchMock = reply([row('2026-12-11', '422481'), row('2026-12-04', '424555')])
    vi.stubGlobal('fetch', fetchMock)
    expect(await loadEIA()).toMatchObject({ stocksM: 422.5, changeM: -2.07, direction: 'draw' })
    expect(decodeURIComponent(fetchMock.mock.calls[0][0])).toContain('facets[series][]=WCESTUS1')
  })

  it('shows nothing when the rows are another series, such as the total with the reserve', async () => {
    vi.stubGlobal('fetch', reply([row('2026-12-11', '685600', 'WCRSTUS1'), row('2026-12-04', '691600', 'WCRSTUS1')]))
    expect(await loadEIA()).toMatchObject({ error: 'no_data' })
  })

  it('shows nothing once a report has been missed', async () => {
    vi.setSystemTime(new Date('2026-12-29T06:00:00Z'))
    vi.stubGlobal('fetch', reply([row('2026-12-11', '422481'), row('2026-12-04', '424555')]))
    expect(await loadEIA()).toMatchObject({ error: 'no_data' })
  })
})
