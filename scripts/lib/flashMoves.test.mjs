import { describe, it, expect } from 'vitest'
import { dayChangePct, detectMoves, stampArticle, todaysArticles, publishBlock, newMoves } from './flashMoves.mjs'

const at = iso => new Date(iso)
const NOW = at('2026-12-28T13:33:00Z') // 19:03 IST
const quote = (last, close, traded = '2026-12-28 19:02:58') => ({ last_price: last, ohlc: { close }, last_trade_time: traded })

describe('dayChangePct', () => {
  it('gives the real 28 Dec nat gas move, not the drift from an old contract', () => {
    expect(dayChangePct(quote(272.8, 291.6), NOW)).toBeCloseTo(-6.45, 2)
  })
  it('gives the real direction for silver on 23 Dec (up, published as -2.44%)', () => {
    expect(dayChangePct(quote(146680, 146260, '2026-12-23 15:56:00'), at('2026-12-23T10:26:37Z'))).toBeCloseTo(0.29, 2)
  })
  it('is null without a previous close, a price or a quote', () => {
    expect(dayChangePct(quote(272.8, 0), NOW)).toBeNull()
    expect(dayChangePct(quote(0, 291.6), NOW)).toBeNull()
    expect(dayChangePct(undefined, NOW)).toBeNull()
  })
  it("is null until the contract has traded today, so yesterday's move isn't repeated", () => {
    const open = at('2026-12-29T03:30:05Z') // 09:00:05 IST
    expect(dayChangePct(quote(272.8, 291.6, '2026-12-28 23:54:59'), open)).toBeNull()
    expect(dayChangePct({ last_price: 272.8, ohlc: { close: 291.6 } }, open)).toBeNull()
  })
})

describe('detectMoves', () => {
  const prices = { mcxGold: 124544, mcxSilver: 148420, mcxCrude: 7601, mcxCopper: 1145.65, mcxNatGas: 272.8 }
  it('lists moves of 1% or more, biggest first', () => {
    const m = detectMoves({ ...prices, mcxDayPct: { gold: -0.64, silver: -1.14, crude: 1.33, copper: -0.47, natgas: -6.45 } })
    expect(m.map(x => [x.key, x.pct, x.isHard, x.direction])).toEqual([
      ['natgas', -6.45, true, 'fell'], ['crude', 1.33, false, 'surged'], ['silver', -1.14, false, 'fell'],
    ])
  })
  it('never falls back to the COMEX % when the MCX % is missing', () => {
    expect(detectMoves({ ...prices, gasPct: -7.7, mcxDayPct: { natgas: null } })).toEqual([])
    expect(detectMoves({ ...prices, gasPct: -7.7 })).toEqual([])
  })
})

describe('limits read from published articles', () => {
  const mdx = '---\ntitle: "x"\ndate: "2026-12-28T17:23:00.000Z"\n---\n\nbody\n\n---\nend'
  const art = (iso, key, pct) => stampArticle(mdx, { move: key ? { key, pct } : undefined, now: at(iso) })

  it('stamps only the front matter and reads it back', () => {
    const raw = art('2026-12-28T11:53:00Z', 'natgas', -5.8642)
    expect(raw).toContain('engineMovePct: -5.86\n---\n\nbody\n\n---\nend')
    expect(todaysArticles([raw], NOW)).toEqual([{ at: at('2026-12-28T11:53:00Z'), key: 'natgas', pct: -5.86 }])
  })
  it("ignores unstamped articles and other days, by the IST date", () => {
    const lateLastNight = art('2026-12-27T18:20:00Z', 'gold', 2) // 23:50 IST on the 27th
    expect(todaysArticles([mdx, lateLastNight], NOW)).toEqual([])
  })
  it('stops a second article 7 minutes later (28 Dec) and a fifth in a day', () => {
    const one = todaysArticles([art('2026-12-28T11:53:00Z', 'natgas', -5.86)], NOW)
    expect(publishBlock(one, at('2026-12-28T12:00:00Z'))).toMatch(/Too soon/)
    expect(publishBlock(one, at('2026-12-28T13:23:00Z'))).toBeNull()
    expect(publishBlock([], NOW)).toBeNull()
    const four = [4, 6, 8, 10].map(h => ({ at: at(`2026-12-28T${String(h).padStart(2, '0')}:00:00Z`) }))
    expect(publishBlock(four, NOW)).toMatch(/Daily cap/)
  })
  it('repeats a commodity only when its move has changed by 2 points', () => {
    const done = [{ at: NOW, key: 'natgas', pct: -5.86 }]
    const move = (key, pct) => ({ key, pct })
    expect(newMoves([move('natgas', -6.45), move('crude', 2.1)], done)).toEqual([move('crude', 2.1)])
    expect(newMoves([move('natgas', -7.9)], done)).toHaveLength(1)
    expect(newMoves([move('natgas', -3.8)], done)).toHaveLength(1)
  })
  it('compares with the latest article on that commodity', () => {
    const done = [{ at: NOW, key: 'natgas', pct: -3 }, { at: NOW, key: 'natgas', pct: -6 }]
    expect(newMoves([{ key: 'natgas', pct: -6.5 }], done)).toEqual([])
  })
})
