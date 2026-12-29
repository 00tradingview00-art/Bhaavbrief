import { afterEach, expect, it, vi } from 'vitest'
import { GET } from './route'

afterEach(() => vi.unstubAllGlobals())

it("prices global stocks from their own daily move, with Barrick as 'B'", async () => {
  const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify({
    chart: { result: [{ meta: { regularMarketPrice: 35.55, regularMarketChangePercent: -0.42, chartPreviousClose: 30 } }] },
  })))
  vi.stubGlobal('fetch', fetchMock)
  const { global } = await (await GET()).json()
  expect(global.B).toEqual({ price: 35.55, changePct: -0.42 })
  expect(global.GOLD).toBeUndefined()
})
