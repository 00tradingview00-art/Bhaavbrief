import { describe, test, expect, vi } from 'vitest'
import { briefUrlFromMdx, briefTitleFromMdx, isBriefPageLive, pingBriefIfLive } from './indexNowBrief.mjs'

const MDX = `---
commodities: ["MCX Crude"]
urlSlug: "2026-12-17-crude-surges-5-as-middle-east-premium-returns-with-force"
title: "Crude Surges 5% as Middle East Premium Returns With Force"
edition: 169
---

body mentions urlSlug: "not-this-one" and title: "Not This Title" in the text
`
const URL = 'https://bhaavbrief.in/briefs/2026-12-17-crude-surges-5-as-middle-east-premium-returns-with-force'
const TITLE = 'Crude Surges 5% as Middle East Premium Returns With Force'

const REAL_PAGE = { status: 200, body: `<html><head><title>${TITLE}</title></head><body><h1>${TITLE}</h1></body></html>` }
// What bhaavbrief.in/briefs/<unknown-slug> really returns (17 Dec 2026): HTTP 200.
const SOFT_404 = { status: 200, body: '<html><head><title>Brief not found | BhaavBrief</title><meta name="robots" content="noindex"/></head></html>' }

const run = (over = {}) => {
  const ping = vi.fn(async () => ({ ok: true, status: 200 }))
  const fetchPage = vi.fn(async () => REAL_PAGE)
  const sleep = vi.fn(async () => {})
  const log = vi.fn()
  const p = pingBriefIfLive({ mdx: MDX, ping, fetchPage, sleep, log, ...over })
  return { p, ping, fetchPage, sleep, log }
}

describe('briefUrlFromMdx / briefTitleFromMdx', () => {
  test('read the frontmatter, not the body', () => {
    expect(briefUrlFromMdx(MDX)).toBe(URL)
    expect(briefTitleFromMdx(MDX)).toBe(TITLE)
  })
  test('null when absent from the frontmatter', () => {
    expect(briefUrlFromMdx('---\ntitle: "x"\n---\n\nurlSlug: "in-body"\n')).toBeNull()
    expect(briefUrlFromMdx('no frontmatter at all')).toBeNull()
    expect(briefTitleFromMdx('---\nedition: 1\n---\n\ntitle: "in body"\n')).toBeNull()
  })
})

describe('isBriefPageLive', () => {
  test('a real page of this brief is live', () => {
    expect(isBriefPageLive(REAL_PAGE, TITLE)).toBe(true)
  })
  test('the HTTP-200 "Brief not found" page is NOT live', () => {
    expect(isBriefPageLive(SOFT_404, TITLE)).toBe(false)
  })
  test('another brief\'s page is not this brief', () => {
    expect(isBriefPageLive({ status: 200, body: '<title>Gold Slips</title>' }, TITLE)).toBe(false)
  })
  test('non-200 and an empty title are never live', () => {
    expect(isBriefPageLive({ status: 404, body: REAL_PAGE.body }, TITLE)).toBe(false)
    expect(isBriefPageLive({ status: 200, body: REAL_PAGE.body }, null)).toBe(false)
  })
  test('matches a title the page HTML-escapes', () => {
    const title = `Gold's "Safe-Haven" Bid & Rupee <Weakness>`
    const body = `<title>Gold&#x27;s &quot;Safe-Haven&quot; Bid &amp; Rupee &lt;Weakness&gt;</title>`
    expect(isBriefPageLive({ status: 200, body }, title)).toBe(true)
  })
})

describe('pingBriefIfLive', () => {
  test('pings once the real page is up', async () => {
    const t = run()
    expect(await t.p).toBe('pinged')
    expect(t.ping).toHaveBeenCalledWith(URL)
    expect(t.fetchPage).toHaveBeenCalledTimes(1)
    expect(t.sleep).not.toHaveBeenCalled()
  })

  test('waits for a deploy that is still landing, then pings', async () => {
    const pages = [{ status: 404, body: '' }, SOFT_404, REAL_PAGE]
    const t = run({ fetchPage: vi.fn(async () => pages.shift()) })
    expect(await t.p).toBe('pinged')
    expect(t.sleep).toHaveBeenCalledTimes(2)
    expect(t.ping).toHaveBeenCalledTimes(1)
  })

  test('never pings a rejected draft whose URL answers 200 with the not-found page', async () => {
    const fetchPage = vi.fn(async () => SOFT_404)
    const t = run({ fetchPage })
    expect(await t.p).toBe('not-live')
    expect(t.ping).not.toHaveBeenCalled()
    expect(fetchPage).toHaveBeenCalledTimes(3)
  })

  test('a network error counts as not live, without throwing', async () => {
    const t = run({ fetchPage: vi.fn(async () => { throw new Error('ECONNRESET') }) })
    expect(await t.p).toBe('not-live')
    expect(t.ping).not.toHaveBeenCalled()
  })

  test('no slug: nothing is fetched or pinged', async () => {
    const t = run({ mdx: '---\ntitle: "x"\n---\n' })
    expect(await t.p).toBe('no-slug')
    expect(t.fetchPage).not.toHaveBeenCalled()
    expect(t.ping).not.toHaveBeenCalled()
  })

  test('IndexNow rejecting the ping is reported, not thrown', async () => {
    const t = run({ ping: vi.fn(async () => ({ ok: false, status: 429 })) })
    expect(await t.p).toBe('rejected-by-indexnow')
  })

  test('a throwing ping never fails the caller', async () => {
    const t = run({ ping: vi.fn(async () => { throw new Error('timeout') }) })
    expect(await t.p).toBe('error')
  })
})
