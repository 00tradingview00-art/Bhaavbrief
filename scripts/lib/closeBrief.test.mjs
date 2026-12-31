import { describe, test, expect } from 'vitest'
import { buildCloseFacts, dayRanges, writeCloseBrief, closeTitle } from './closeBrief.mjs'
import { checkCloseNumbers } from './closeNumbersCheck.mjs'
import { eiaReleases } from './upcomingEvents.mjs'

const inst = (price, prevClose, extra = {}) => ({ price, prevClose, changePct: (price / prevClose - 1) * 100, ...extra })
const quote = (last_price, close, low, high, day = '2026-12-30') => ({ last_price, last_trade_time: `${day} 23:54:59`, ohlc: { open: close, high, low, close } })

// 30 December 2026, MCX's own figures: crude's previous close was 7,433 and the day closed at 7,225.
function input(over = {}) {
  const now = new Date('2026-12-30T18:35:00Z') // 12:05 AM IST on the 31st
  return {
    now, session: '2026-12-30', releases: eiaReleases('2026-12-30'), expiries: { crude: '2027-01-19' },
    snapshot: {
      generatedAt: new Date(now - 60_000).toISOString(),
      instruments: {
        MCX_GOLD: inst(123051, 123690), MCX_SILVER: inst(145283, 147323), MCX_CRUDE: inst(7225, 7433),
        MCX_COPPER: inst(1141, 1132.85), MCX_NATGAS: inst(259.1, 262.6),
        COMEX_GOLD: inst(3530.1, 3564.2), COMEX_SILVER: inst(40.1, 41), WTI: inst(76.4, 78.93), COMEX_COPPER: inst(5.61, 5.58), HENRY_HUB: inst(2.74, 2.77),
        USDINR: inst(93.9, 93.85),
      },
      worldPriceTimes: Object.fromEntries(['COMEX_GOLD', 'COMEX_SILVER', 'WTI', 'COMEX_COPPER', 'HENRY_HUB']
        .map(k => [k, new Date(now - 11 * 60_000).toISOString()])),
    },
    quotes: {
      gold: quote(123051, 123690, 122714, 124168), silver: quote(145283, 147323, 144851, 148388), crude: quote(7225, 7433, 7187, 7401),
      copper: quote(1141, 1132.85, 1128.4, 1144.9), natgas: quote(259.1, 262.6, 254, 265.7),
    },
    ...over,
  }
}
const ranges = f => dayRanges(f)

describe('the evening brief', () => {
  test('states the real previous close, move and range', () => {
    const { mdx } = writeCloseBrief(buildCloseFacts(input()))
    expect(mdx).toContain('MCX Crude had the biggest move')
    expect(mdx).toContain('**₹7,225** per barrel, **down 2.80% (₹208)** from its previous close of ₹7,433')
    expect(mdx).toContain('**MCX Crude**: ₹7,187 to ₹7,401, a range of ₹214. It ended near the day\'s low.')
  })

  test('says the day has ended only after the close', () => {
    const after = buildCloseFacts(input())
    expect(closeTitle(after)).toBe('MCX close 30 Dec 2026: Crude down 2.80%, Silver down 1.38%')
    const now = new Date('2026-12-30T15:35:00Z')
    const i = input({ now })
    i.snapshot.generatedAt = now.toISOString()
    const during = buildCloseFacts(i)
    expect(closeTitle(during)).toMatch(/^MCX at 9:05 PM, 30 Dec 2026: /)
    const { mdx } = writeCloseBrief(during)
    expect(mdx).toContain('MCX is still open and closes at 11:55 PM IST')
    expect(mdx).not.toMatch(/last traded|closing price|ended/i)
  })

  test('dates a report by the session, before and after its release', () => {
    expect(writeCloseBrief(buildCloseFacts(input())).mdx).toContain('was due Wednesday 30 December, 9:00 PM IST')
    const now = new Date('2026-12-30T14:30:00Z')
    const i = input({ now })
    i.snapshot.generatedAt = now.toISOString()
    expect(writeCloseBrief(buildCloseFacts(i)).mdx).toMatch(/Petroleum Status Report \(crude\): today, /)
  })

  // 1 January: MCX trades in the morning only.
  test('knows a holiday evening is after the close', () => {
    const now = new Date('2027-01-01T15:35:00Z')
    const i = input({ now, session: '2027-01-01' })
    i.snapshot.generatedAt = now.toISOString()
    for (const q of Object.values(i.quotes)) q.last_trade_time = '2027-01-01 16:59:58'
    expect(closeTitle(buildCloseFacts(i))).toMatch(/^MCX close 1 Jan 2027: /)
  })

  test('names no cause, gives no advice and makes no forecast', () => {
    const { mdx } = writeCloseBrief(buildCloseFacts(input()))
    expect(mdx).not.toMatch(/\b(because|due to|driven by|amid|on the back of|will|likely|could|should|support|resistance|buy|sell|bullish|bearish)\b/i)
    expect(mdx).toContain('we are not naming a cause')
  })

  test.each([
    ['a stale price', i => { i.snapshot.instruments.MCX_COPPER.stale = true }],
    ['a trade from an earlier day', i => { i.quotes.copper.last_trade_time = '2026-12-29 23:54:59' }],
    ['two different previous closes', i => { i.quotes.copper.ohlc.close = 1141 }],
    ['a price outside its own range', i => { i.quotes.copper.ohlc.high = 1139 }],
    ['a move that does not fit its prices', i => { i.snapshot.instruments.MCX_COPPER.changePct = 3 }],
    ['no quote', i => { delete i.quotes.copper }],
    ['a different last price', i => { i.quotes.copper.last_price = 1200 }],
  ])('leaves a contract out for %s', (_, breakIt) => {
    const i = input()
    breakIt(i)
    const f = buildCloseFacts(i)
    expect(f.leftOut.map(l => l.key)).toEqual(['copper'])
    const { mdx } = writeCloseBrief(f)
    expect(mdx).not.toMatch(/copper/i)
    expect(mdx).toContain('We leave out any contract whose price we could not confirm.')
  })

  test('writes nothing without enough confirmed prices, or from an old snapshot', () => {
    const few = input()
    few.quotes = { gold: few.quotes.gold, silver: few.quotes.silver }
    expect(() => buildCloseFacts(few)).toThrow('Only 2 confirmed MCX prices')
    const old = input()
    old.snapshot.generatedAt = new Date(old.now - 21 * 60_000).toISOString()
    expect(() => buildCloseFacts(old)).toThrow('not from this run')
  })

  test('leaves out a world move that MCX does not support', () => {
    const i = input()
    i.snapshot.instruments.WTI.moveUnconfirmed = true
    const { mdx } = writeCloseBrief(buildCloseFacts(i))
    expect(mdx).not.toContain('WTI')
    expect(mdx).toContain('- COMEX gold: $3,530.10/oz')
  })

  // 31 December 2026: Yahoo's futures feed stopped at 8:34 PM IST and kept
  // answering with that price.
  test('leaves out world prices that stopped moving, and keeps the MCX part', () => {
    const i = input()
    const whole = writeCloseBrief(buildCloseFacts(i)).mdx
    expect(whole).toContain('## World prices and the rupee')
    expect(whole).not.toContain('We leave out any world price')
    for (const k of Object.keys(i.snapshot.worldPriceTimes)) i.snapshot.worldPriceTimes[k] = '2026-12-30T15:04:58.000Z'
    const f = buildCloseFacts(i)
    expect(f.worldLeftOut).toHaveLength(5)
    expect(f.leftOut).toEqual([])
    const { mdx } = writeCloseBrief(f)
    expect(mdx).not.toMatch(/COMEX|WTI|Henry Hub|\$|World prices/)
    expect(mdx).toContain('## The rupee\n\n- US dollar: ₹93.90')
    expect(mdx).toContain('We leave out any world price we could not confirm.')
    const mcxPart = t => t.slice(0, t.indexOf('## World prices and the rupee') === -1 ? t.indexOf('## The rupee') : t.indexOf('## World prices and the rupee'))
    expect(mcxPart(mdx)).toBe(mcxPart(whole))
  })

  test('leaves out only the world price that is old, or has no time', () => {
    const i = input()
    i.snapshot.worldPriceTimes.WTI = new Date(i.now - 32 * 60_000).toISOString()
    delete i.snapshot.worldPriceTimes.HENRY_HUB
    const f = buildCloseFacts(i)
    expect(f.worldLeftOut.map(l => l.key).sort()).toEqual(['HENRY_HUB', 'WTI'])
    expect(writeCloseBrief(f).mdx).toContain('COMEX silver')
  })
})

describe('the exact number check', () => {
  const i = input()
  const f = buildCloseFacts(i)
  const { mdx } = writeCloseBrief(f)
  const check = text => checkCloseNumbers(text, i.snapshot.instruments, ranges(f))

  test('passes the brief as written', () => expect(check(mdx)).toEqual([]))

  // Each of these reached a real draft or a published brief.
  test.each([
    ['the day\'s close as the previous close', 'previous close of ₹7,433', 'previous close of ₹7,225.5'],
    ['a rupee move worked out wrongly', '(₹208)', '(₹308)'],
    ['a range from the wrong pair', 'a range of ₹214', 'a range of ₹176'],
    ['a move with the wrong sign', 'down 2.80%', 'up 2.80%'],
    ['a rise printed as a fall', 'MCX Copper**: ₹1,141.00 per kg, up', 'MCX Copper**: ₹1,141.00 per kg, down'],
    ['another contract\'s price', '₹7,187 to', '₹1,22,714 to'],
    ['a wrong world price', '$76.40', '$78.40'],
    ['a wrong title', 'Crude down 2.80%, Silver', 'Crude down 2.90%, Silver'],
  ])('rejects %s', (_, from, to) => {
    expect(mdx).toContain(from)
    expect(check(mdx.replace(from, to)).length).toBeGreaterThan(0)
  })
})
