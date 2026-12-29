import { describe, it, expect } from 'vitest'
import { getAllResearch, getResearchBySlug } from './research'

const CORRECTED = ['2026-08-31-jackson-hole', '2026-09-01-gold-silver-basis-divergence']

// Direct instructions to open, close or size a position. Pro research explains
// what data showed; it never tells a reader to trade.
const TRADE_INSTRUCTIONS =
  /\b(buy|sell|write|short|long)\s+(the|a|gold|silver|crude)\s+[^.]{0,30}(₹|CE\b|PE\b|vol\b|straddle|strangle|spread)|options positioning suggestion|\b(exit|cut|close)\s+(the|it)\b/i

describe('corrected research', () => {
  it.each(CORRECTED)('%s stays published and shows a dated correction', slug => {
    const article = getResearchBySlug(slug)
    expect(article?.meta.published).toBe(true)
    expect(article?.meta.corrected).toBe(true)
    expect(article?.meta.correctedAt).toBe('2026-12-29')
    expect(article?.meta.correctionNote).toBeTruthy()
  })

  it('no published research gives a trade instruction', () => {
    for (const { slug } of getAllResearch()) {
      expect(getResearchBySlug(slug)?.content ?? '', slug).not.toMatch(TRADE_INSTRUCTIONS)
    }
  })

  it('the pattern catches the wording that was removed', () => {
    expect('buy the ₹1,54,500 straddle').toMatch(TRADE_INSTRUCTIONS)
    expect('exit the short call spread immediately').toMatch(TRADE_INSTRUCTIONS)
  })
})
