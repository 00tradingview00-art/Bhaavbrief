import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadInput, publishPost, notYetReported, logBlocked, saveLastPrices } from './feedFiles.mjs'
import { FEED_COMMODITIES, MAX_SOURCE_GAP_PTS, checkSources, closeMoves, rankMove, calendarFor } from './feedFacts.mjs'
import { checkPost } from './feedCheck.mjs'
import { runFeed } from './feedRun.mjs'
import { resolveUsdinr } from './resolveUsdinr.mjs'
import { MOVE_THRESHOLD_HARD } from './flashMoves.mjs'

const events = JSON.parse(fs.readFileSync('data/event-map.json', 'utf8')).events
const constants = JSON.parse(fs.readFileSync('data/commodity-constants.json', 'utf8'))
const commodity = key => FEED_COMMODITIES.find(c => c.key === key)

const quote = (price, prevClose, at, extra) => ({ price, prevClose, changePct: (price / prevClose - 1) * 100, asOf: at, ...extra })
const world = (price, changePct, at) => ({ price, changePct, asOf: at })

// Real prices from 23 December 2026, 3:56 PM IST. Everything else barely moved.
const AT = '2026-12-23T10:26:37.000Z'
const NOW = new Date('2026-12-23T10:27:00.000Z')
const snapshot = (over = {}) => ({
  generatedAt: AT,
  instruments: {
    MCX_CRUDE: quote(7566, 7848, AT),
    WTI: world(81.47, -3.4, AT),
    MCX_SILVER: quote(146680, 146260, AT),
    COMEX_SILVER: world(41.2, 0.5, AT),
    USDINR: quote(92.75, 92.9, AT, { second: 92.81 }),
    ...over,
  },
})
const input = (over = {}) => ({
  snapshot: snapshot(over.instruments), now: NOW, articles: [], history: [], expiries: {}, events, constants,
  contracts: { crude: { expiry: '2027-01-19' }, silver: { expiry: '2027-03-05' }, natgas: { expiry: '2026-12-28' } },
  ...over.input,
})
const check = (over, opts) => checkSources(commodity('crude'), snapshot(over), { now: NOW, expiry: '2027-01-19', ...opts })

describe('checkSources', () => {
  it('accepts a move that the world price and the rupee support', () => {
    const r = check()
    expect(r.status).toBe('ok')
    expect(r.worldInRupeesPct).toBeCloseTo(-3.56, 2)
  })
  it('blocks the false moves that were published: 15 points apart, and in opposite directions', () => {
    // 28 Dec: gas "-16.24%" against a contract that had moved about -6%
    expect(check({ MCX_CRUDE: quote(272.8, 325.7, AT), WTI: world(2.9, -6, AT) })).toMatchObject({ status: 'blocked' })
    expect(check({ WTI: world(81.47, 0.3, AT) }).reasons[0]).toMatch(/MCX says -3.59% but WTI crude in rupees says 0.14%/)
  })
  it('allows a gap of 1.5 points, not more, and never opposite directions', () => {
    const flat = { USDINR: quote(92.9, 92.9, AT, { second: 92.9 }) }
    expect(check({ ...flat, WTI: world(81, -2.1, AT) }).status).toBe('ok')
    expect(check({ ...flat, WTI: world(81, -2.0, AT) }).status).toBe('blocked')
    expect(MAX_SOURCE_GAP_PTS).toBeLessThan(MOVE_THRESHOLD_HARD)
  })
  it('says nothing about small moves or yesterday\'s price', () => {
    expect(check({ MCX_CRUDE: quote(7700, 7848, AT) }).status).toBe('quiet')
    expect(check({ MCX_CRUDE: quote(7566, 7848, '2026-12-22T18:24:00.000Z') }).status).toBe('quiet')
  })
  it('blocks when either price is not live', () => {
    expect(check({ MCX_CRUDE: quote(7566, 7848, '2026-12-23T09:00:00.000Z') }).reasons).toEqual(['The MCX price is not live.'])
    expect(check({ MCX_CRUDE: quote(7566, 7848, undefined) }).reasons).toEqual(['The MCX price is not live.'])
    expect(check({ MCX_CRUDE: quote(7566, 7848, AT, { stale: true }) }).status).toBe('blocked')
    expect(check({ WTI: world(81.47, -3.4, '2026-12-22T19:00:00.000Z') }).reasons[0]).toMatch(/no live WTI crude price/)
    expect(check({ WTI: undefined }).status).toBe('blocked')
    expect(checkSources(commodity('crude'), { ...snapshot(), generatedAt: '2026-12-23T04:01:00.000Z' }, { now: NOW, expiry: '2027-01-19' }).status).toBe('blocked')
  })
  it('needs two sources for the rupee, and they must agree', () => {
    expect(check({ USDINR: quote(92.75, 92.9, AT) }).reasons).toEqual(['There is only one source for the rupee.'])
    expect(check({ USDINR: quote(92.75, 92.9, AT, { second: 94.2 }) }).reasons[0]).toMatch(/disagree on the rupee/)
  })
  it("blocks an earlier day's rupee move, but not this evening's closing price", () => {
    const rupee = asOf => ({ USDINR: quote(92.75, 92.9, asOf, { second: 92.81 }) })
    expect(check(rupee('2026-12-22T11:30:00.000Z')).reasons).toEqual([expect.stringMatching(/rupee has not traded today/)])
    expect(check(rupee(null)).status).toBe('blocked')
    expect(check(rupee('2026-12-23T03:31:00.000Z')).status).toBe('ok')
    // through the function that picks the rupee source, which once dropped the time
    const picked = resolveUsdinr(quote(92.75, 92.9, AT), null, null, null)
    expect(check({ USDINR: { ...picked, second: 92.81 } }).status).toBe('ok')
  })
  it('blocks a percentage that does not fit its own prices, and a contract on its last day', () => {
    expect(check({ MCX_CRUDE: { ...quote(7566, 7848, AT), changePct: -3.2 } }).status).toBe('blocked')
    expect(check({}, { expiry: '2026-12-23' }).reasons[0]).toMatch(/expires today/)
    expect(check({}, { expiry: undefined }).status).toBe('blocked')
  })
})

describe('how unusual a move is', () => {
  const file = (date, prevClose, price = 1) => ({ date, snapshot: { instruments: { MCX_CRUDE: { prevClose, price } } } })
  it('uses official closes, never the price in a file saved mid-session', () => {
    // Monday closed at 110 but its own file says 104
    expect(closeMoves([file('2026-12-14', 100, 104), file('2026-12-15', 110)], 'MCX_CRUDE')).toEqual([expect.closeTo(10)])
  })
  it('leaves out a contract change and a missing day', () => {
    const files = [file('2026-12-17', 100), file('2026-12-18', 101), file('2026-12-21', 140), file('2026-12-23', 141)]
    expect(closeMoves(files, 'MCX_CRUDE', ['2026-12-18'])).toEqual([expect.closeTo(1)])
  })
  it('says nothing with too few sessions', () => {
    expect(rankMove(3, Array(39).fill(1))).toBeNull()
    expect(rankMove(-3, [...Array(40).fill(1), -4, 5])).toEqual({ sessions: 42, bigger: 2 })
  })
})

describe('calendarFor', () => {
  it("finds today's release after the saved date has moved to next week", () => {
    const now = new Date('2026-12-16T16:05:00.000Z') // Wednesday 9:35 PM IST
    const c = calendarFor('crude', events, now)
    expect(c.dueToday.map(e => [e.id, e.at.toISOString()])).toEqual([['eia_petroleum_status_report', '2026-12-16T15:30:00.000Z']])
    expect(c.next[0].at.toISOString()).toBe('2026-12-23T15:30:00.000Z')
  })
  it('never offers a hand-typed date that has passed', () => {
    const stale = { id: 'us_cpi', name: 'US CPI', cadence_type: 'manual', impact_tier: 'high', affected_contracts: ['gold'], next_release_utc: '2026-10-14T12:30:00Z' }
    expect(calendarFor('gold', [stale], NOW)).toEqual({ dueToday: [], next: [] })
  })
})

describe('runFeed', () => {
  it('publishes the checked move with every number filled in from the facts', () => {
    const { post, blocked } = runFeed(input())
    expect(blocked).toEqual([])
    expect(post.mdx).toContain('title: "MCX Crude down 3.59% to ₹7,566, WTI crude down 3.40%"')
    expect(post.mdx).toContain('That is ₹282 per barrel, or ₹28,200 on one lot of 100 barrels.')
    expect(post.mdx).toContain('We have not confirmed a cause for this move')
    expect(post.mdx).toContain('- EIA Weekly Petroleum Status Report: Wednesday 23 December, 9:00 PM IST')
  })
  it('publishes nothing for the 28 December gas move, on the contract\'s last day', () => {
    const at = '2026-12-28T10:00:00.000Z'
    const instruments = { MCX_NATGAS: quote(272.8, 291.6, at), HENRY_HUB: world(2.9, -6.2, at), USDINR: quote(93, 92.9, at, { second: 93 }) }
    const r = runFeed({ ...input(), snapshot: { generatedAt: at, instruments }, now: new Date(at) })
    expect(r.post).toBeNull()
    expect(r.blocked).toEqual([expect.objectContaining({ key: 'natgas', reasons: [expect.stringMatching(/expires today/)] })])
  })
  it('blocks, with the reason, an alert whose finished text fails the check', () => {
    const odd = { ...constants, crude: { ...constants.crude, mcxLotSizeBarrels: 100.5 } }
    const r = runFeed(input({ input: { constants: odd } }))
    expect(r.post).toBeNull()
    expect(r.blocked).toEqual([expect.objectContaining({ key: 'crude', reasons: [expect.stringMatching(/^NUMBER: the number "100.5"/)] })])
  })
  it('does not repeat a move already written about, and still reports blocked ones while waiting', () => {
    const early = [{ at: new Date('2026-12-23T05:00:00Z'), key: 'crude', pct: -3 }]
    expect(runFeed(input({ input: { articles: early } })).post).toBeNull()
    const justNow = [{ at: new Date('2026-12-23T10:00:00Z'), key: 'gold', pct: 2 }]
    const r = runFeed(input({ instruments: { WTI: world(81, 1, AT) }, input: { articles: justNow } }))
    expect(r.waiting).toMatch(/Too soon/)
    expect(r.blocked).toHaveLength(1)
  })
})

describe('checkPost', () => {
  const { post } = runFeed(input())
  const broken = (from, to) => {
    expect(post.mdx).toContain(from)
    return checkPost(post.mdx.replace(from, to), post.facts)
  }
  it('passes the finished alert', () => expect(checkPost(post.mdx, post.facts)).toEqual([]))
  it('blocks a wrong number anywhere in the text', () => {
    expect(broken('down 3.59% to', 'down 3.95% to')).toHaveLength(1)
    expect(broken('₹28,200', '₹2,82,000')).toHaveLength(1)
    expect(broken('at $81.47', 'at $84.17')).toHaveLength(1)
    expect(broken('priceAtPublish: 7566', 'priceAtPublish: 7848')).toHaveLength(1)
    expect(broken('9:00 PM', '8:30 PM')).not.toEqual([])
  })
  it('blocks the right number with the wrong direction', () => {
    expect(broken('**down 3.59%**', '**up 3.59%**')).toEqual([expect.stringMatching(/^NUMBER: the move "up 3.59%"/)])
  })
  it('blocks records, causes, forecasts, advice and events outside the calendar', () => {
    const add = text => broken('**Why it moved**\n\n', `**Why it moved**\n\n${text} `).map(i => i.split(':')[0])
    expect(add('Crude is at a record.')).toEqual(['RECORD'])
    expect(add('It is a 20-day low.')).toContain('NUMBER')
    expect(add('Crude fell because stocks rose.')).toEqual(['CAUSE'])
    expect(add('It will fall further.')).toEqual(['FORECAST'])
    expect(add('Traders can buy here.')).toEqual(['ADVICE'])
    expect(add('OPEC met today.')).toEqual(['EVENT'])
    expect(add('The EIA Weekly Petroleum Status Report is next.')).toEqual([])
  })
  it('allows the month of May but not "may"', () => {
    expect(broken('**Why it moved**', '**Why it may move**')).toEqual([expect.stringMatching(/^FORECAST/)])
    const facts = { ...post.facts, expiry: '2027-05-05' }
    expect(checkPost(post.mdx.replace('**Why it moved**', 'It expires on 5 May.'), facts)).toEqual([])
  })
  it('blocks text without front matter', () => expect(checkPost('MCX Crude down 3.59%', post.facts)).toHaveLength(1))
})

describe('feed files', () => {
  let root
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'feed-'))
    for (const dir of ['content/articles', 'data/history']) fs.mkdirSync(path.join(root, dir), { recursive: true })
    for (const f of ['contract-expiries', 'event-map', 'commodity-constants']) fs.copyFileSync(`data/${f}.json`, path.join(root, `data/${f}.json`))
    fs.writeFileSync(path.join(root, 'data/kite-instruments.json'), JSON.stringify(input().contracts))
    fs.writeFileSync(path.join(root, 'data/market-snapshot.json'), JSON.stringify(snapshot()))
    fs.writeFileSync(path.join(root, 'data/history/2026-12-23.json'), JSON.stringify(snapshot()))
  })
  afterEach(() => fs.rmSync(root, { recursive: true }))

  it('publishes from the files, then remembers it without Redis', () => {
    const { post } = runFeed(loadInput(root, NOW))
    const slug = publishPost(root, post, NOW)
    expect(slug).toBe('2026-12-23-mcx-crude-down-3-59-to-7-566-wti-crude-down-3-40')
    const saved = fs.readFileSync(path.join(root, `content/articles/${slug}.mdx`), 'utf8')
    expect(saved).toContain('engineMoveKey: "crude"\nengineMovePct: -3.59\n---\n\n**What happened**')
    expect(() => publishPost(root, post, NOW)).toThrow(/already exists/)
    const later = new Date(NOW.getTime() + 10 * 60_000)
    expect(runFeed(loadInput(root, later))).toMatchObject({ post: null, waiting: expect.stringMatching(/Too soon/) })
  })
  it('saves only live prices, with the time they were fetched', () => {
    const saved = () => JSON.parse(fs.readFileSync(path.join(root, 'data/mcx-last-prices.json'), 'utf8'))
    const write = s => fs.writeFileSync(path.join(root, 'data/market-snapshot.json'), JSON.stringify(s))
    write(snapshot({ MCX_SILVER: quote(146680, 146260, AT, { stale: true }) }))
    expect(saveLastPrices(root, NOW)).toBe(true)
    expect(saved()).toMatchObject({ ts: AT, crude: 7566, silver: null, silverPct: 0, gold: null })
    expect(saved().crudePct).toBeCloseTo(-3.593, 3)
    // a failed fetch leaves an old snapshot; prices without a trade time are not from Kite
    expect(saveLastPrices(root, new Date(NOW.getTime() + 60 * 60_000))).toBe(false)
    write(snapshot({ MCX_CRUDE: quote(1, 1), MCX_SILVER: quote(1, 1) }))
    expect(saveLastPrices(root, NOW)).toBe(false)
    expect(saved().crude).toBe(7566)
  })
  it('reports a blocked commodity once a day', () => {
    const blocked = [{ key: 'crude', name: 'MCX Crude', pct: -3.6, reasons: ['x'] }]
    expect(notYetReported(root, blocked, NOW)).toEqual(blocked)
    logBlocked(root, blocked, NOW)
    expect(notYetReported(root, blocked, new Date(NOW.getTime() + 3600_000))).toEqual([])
    expect(notYetReported(root, [{ ...blocked[0], key: 'gold' }], NOW)).toHaveLength(1)
    expect(notYetReported(root, blocked, new Date(NOW.getTime() + 24 * 3600_000))).toEqual(blocked)
  })
})
