import { describe, it, expect } from 'vitest'
import { stampArticle, todaysArticles, publishBlock, newMoves } from './flashMoves.mjs'

const at = iso => new Date(iso)
const NOW = at('2026-12-28T13:33:00Z') // 19:03 IST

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
