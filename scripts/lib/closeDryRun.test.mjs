import { describe, it, expect } from 'vitest'
import {
  assertScratchWorkspace, hoursAfterSlot, summarizeDraft, referenceFrom,
  parseGateIssues, outcomeOf, renderSummary, proseOf, splitProse,
} from './closeDryRun.mjs'

const DRAFT = `---
title: "Crude Leads MCX Lower as Metals Fade"
edition: evening-brief
date: "2026-12-15T18:30:00.000Z"
---

## What happened

MCX Crude closed at ₹5,412 per barrel, down 1.2% on the session. Silver slipped 0.4% to ₹148,900 per kg.

**Why it matters:** a stronger dollar pressed [metals](https://example.com/x) lower. Traders watch the overnight COMEX session next.

<Callout>Not investment advice.</Callout>
`

describe('assertScratchWorkspace', () => {
  it('only allows the marked dry-run workflow on a runner', () => {
    expect(assertScratchWorkspace({ GITHUB_ACTIONS: 'true', CLOSE_DRYRUN_SCRATCH: '1' })).toEqual({ ok: true })
  })
  it('refuses a developer machine, so a real published close is never deleted', () => {
    const r = assertScratchWorkspace({ CLOSE_DRYRUN_SCRATCH: '1' })
    expect(r.ok).toBe(false)
    expect(r.reason).toMatch(/GitHub Actions/)
  })
  it('refuses a runner that was not marked by close-dryrun.yml', () => {
    const r = assertScratchWorkspace({ GITHUB_ACTIONS: 'true' })
    expect(r.ok).toBe(false)
    expect(r.reason).toMatch(/CLOSE_DRYRUN_SCRATCH/)
  })
})

describe('assertScratchWorkspace with a different flag', () => {
  it('checks the flag it is given, not the close dry-run flag', () => {
    expect(assertScratchWorkspace({ GITHUB_ACTIONS: 'true', BRIEF_DRYRUN_SCRATCH: '1' }, 'BRIEF_DRYRUN_SCRATCH')).toEqual({ ok: true })
    const r = assertScratchWorkspace({ GITHUB_ACTIONS: 'true', CLOSE_DRYRUN_SCRATCH: '1' }, 'BRIEF_DRYRUN_SCRATCH')
    expect(r.ok).toBe(false)
    expect(r.reason).toMatch(/BRIEF_DRYRUN_SCRATCH/)
  })
})

describe('proseOf and splitProse', () => {
  it('keeps link text, drops targets, tags, heading marks, bullets and emphasis', () => {
    const p = proseOf('## Head\n\n- **Bold** [link](https://x.y) <b>tag</b> text.')
    expect(p).toMatch(/^Head\s+Bold link\s+tag\s+text\.$/)
    expect(p).not.toMatch(/##|\*\*|https|<b>|\]\(/)
  })
  it('splits sentences but not on decimals or rupee amounts', () => {
    const { paragraphs, sentences } = splitProse('Gold fell 0.4% to ₹125,830. Silver rose. \n\nNext para here.')
    expect(paragraphs).toHaveLength(2)
    expect(sentences).toEqual(['Gold fell 0.4% to ₹125,830.', 'Silver rose.', 'Next para here.'])
  })
})

describe('hoursAfterSlot', () => {
  it('measures from 21:00 IST on the session date', () => {
    expect(hoursAfterSlot(new Date('2026-12-17T15:35:00Z'), '2026-12-17')).toBe(0.1) // 21:05 IST
    expect(hoursAfterSlot(new Date('2026-12-16T22:43:00Z'), '2026-12-16')).toBe(7.2) // the 04:13 IST run that published the 16 Dec close
  })
  it('is negative before the slot', () => {
    expect(hoursAfterSlot(new Date('2026-12-17T12:00:00Z'), '2026-12-17')).toBeLessThan(0)
  })
})

describe('summarizeDraft', () => {
  const s = summarizeDraft(DRAFT)
  it('reads the title from the frontmatter and ignores it in the counts', () => {
    expect(s.title).toBe('Crude Leads MCX Lower as Metals Fade')
  })
  it('counts words, sentences and paragraphs of the prose only', () => {
    expect(s.paragraphs).toBe(4)
    expect(s.sentences).toBe(6)
    // "What happened" heading counts as one short sentence-like line; JSX tags are dropped
    expect(s.words).toBeGreaterThan(30)
    expect(s.words).toBeLessThan(60)
  })
  it('counts figures: rupee and dollar amounts and percentages', () => {
    expect(s.figures).toBe(4) // ₹5,412, 1.2%, 0.4%, ₹148,900
  })
  it('does not split on decimals', () => {
    expect(summarizeDraft('---\ntitle: "t"\n---\n\nSilver fell 0.4% to 148.9 today.').sentences).toBe(1)
  })
  it('reports the share of long sentences', () => {
    const long = Array(35).fill('word').join(' ') + '.'
    const s2 = summarizeDraft(`---\ntitle: "t"\n---\n\n${long} Short one here.`)
    expect(s2.sentences).toBe(2)
    expect(s2.longSentencePct).toBe(50)
  })
  it('handles an empty body without dividing by zero', () => {
    const e = summarizeDraft('---\ntitle: "t"\n---\n')
    expect(e).toMatchObject({ words: 0, sentences: 0, avgSentenceWords: 0, longSentencePct: 0 })
  })
})

describe('referenceFrom', () => {
  it('takes medians of the published closes', () => {
    const r = referenceFrom([
      { words: 300, avgSentenceWords: 20, figures: 10 },
      { words: 400, avgSentenceWords: 24, figures: 14 },
      { words: 500, avgSentenceWords: 22, figures: 12 },
    ])
    expect(r).toEqual({ n: 3, medianWords: 400, medianAvgSentenceWords: 22, medianFigures: 12 })
  })
  it('is empty-safe', () => {
    expect(referenceFrom([])).toEqual({ n: 0, medianWords: null, medianAvgSentenceWords: null, medianFigures: null })
  })
})

describe('parseGateIssues', () => {
  const OUT = `
=== BhaavBrief publish gate ===
 - NUMBER: "₹471" not within 15% of any snapshot value or delta — hallucinated or stale?
 - PARITY-WARN: Gold import-parity spread 13.6% vs silver 16.23% — 2.63pt gap exceeds 2pt tolerance.
 - SEMANTIC-BLOCK: Silver percentage change mismatch.

BLOCKED: 2 blocking issue(s). Brief NOT published.`
  it('lists the gate issue lines with their codes', () => {
    const issues = parseGateIssues(OUT)
    expect(issues.map((i) => i.code)).toEqual(['NUMBER', 'PARITY-WARN', 'SEMANTIC-BLOCK'])
    expect(issues[0].text).toMatch(/^"₹471" not within 15%/)
  })
  it('returns nothing for a pass and for missing output', () => {
    expect(parseGateIssues('=== BhaavBrief publish gate ===\nPASS — no issues found.')).toEqual([])
    expect(parseGateIssues(undefined)).toEqual([])
  })
})

describe('outcomeOf', () => {
  const base = { windowOk: true, snapshotExit: 0, draftPath: 'content/articles/x.mdx', gateExit: 0 }
  it('passes, blocks and flags a broken gate from the exit code', () => {
    expect(outcomeOf(base)).toBe('DRAFT PASSED the gate')
    expect(outcomeOf({ ...base, gateExit: 1 })).toMatch(/BLOCKED by the gate/)
    expect(outcomeOf({ ...base, gateExit: 2 })).toMatch(/GATE COULD NOT RUN/)
  })
  it('explains why there is no draft, most upstream cause first', () => {
    expect(outcomeOf({ ...base, windowOk: false })).toMatch(/^NOT RUN/)
    expect(outcomeOf({ ...base, snapshotExit: 3 })).toMatch(/Kite session expired/)
    expect(outcomeOf({ ...base, snapshotExit: 1 })).toMatch(/snapshot failed \(exit 1\)/)
    expect(outcomeOf({ ...base, draftPath: null })).toMatch(/wrote no file/)
    expect(outcomeOf({ ...base, gateExit: null })).toMatch(/gate did not run/)
  })
})

describe('renderSummary', () => {
  const draft = summarizeDraft(DRAFT)
  const p = {
    session: '2026-12-17', startedAtIST: '17 Dec 21:06', lateHours: 0.1,
    windowOk: true, snapshotExit: 0, draftPath: 'content/articles/x.mdx', gateExit: 1,
    draft, live: null, reference: { n: 5, medianWords: 320, medianAvgSentenceWords: 21, medianFigures: 11 },
    gateIssues: [{ code: 'NUMBER', text: '"₹471" not within 15% of any snapshot value' }],
  }
  const md = renderSummary(p)
  it('leads with the outcome and states that nothing is published', () => {
    expect(md).toMatch(/\*\*DRAFT BLOCKED by the gate/)
    expect(md).toMatch(/Publishes nothing/)
  })
  it('compares the draft with the live close and the recent median', () => {
    expect(md).toMatch(/none published yet/)
    expect(md).toMatch(/Median of last 5 published/)
  })
  it('lists the gate issues', () => {
    expect(md).toMatch(/- `NUMBER`: "₹471"/)
  })
  it('never contains the draft body', () => {
    expect(md).not.toMatch(/stronger dollar pressed/)
  })
  it('keeps a pipe in a title from breaking the table', () => {
    const md2 = renderSummary({ ...p, draft: { ...draft, title: 'Gold | Silver' } })
    expect(md2).toMatch(/Gold \\\| Silver/)
  })
  it('renders without a draft', () => {
    const md3 = renderSummary({ session: '2026-12-17', windowOk: false })
    expect(md3).toMatch(/NOT RUN/)
    expect(md3).not.toMatch(/Readability/)
  })
})
