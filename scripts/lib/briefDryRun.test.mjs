import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  narrativeOf, sectionsOf, edgeCheck, briefMetrics, referenceFromMetrics,
  draftVerdict, headline, renderSummary, V6_BUDGETS, EXPECTED_SECTIONS, BRIEF_SCRATCH_FLAG, liveVersionOk,
} from './briefDryRun.mjs'

const SNAPSHOT = { instruments: { WTI: { price: 80 }, COMEX_GOLD: { price: 3700 } } }

// A published-looking brief: frontmatter, injected lines and table, the model's sections, trailing link.
const brief = ({ headingNote = '', edge = 'edgeMetric: "WTI"\nedgeLevel: 81\nedgeCondition: "above"', macro, extra = '' } = {}) => `---
title: "Crude Climbs While Gold Slips"
edition: 170
${edge}
---

**MCX Gold ₹125830 | Crude ₹7490** — Gold **-0.98%**

**Yesterday's Edge — Result:** Edition #169 watched WTI. **Confirmed ✓**

## Price Bridge

| Commodity | Global Price |
|---|---|
| Gold | $3697/oz |

## Macro Thread${headingNote}

${macro ?? 'Oil rose after supply worries grew. That lifts MCX crude today. Watch the rig count tonight.'}

## Oil Premium Splits the Market — BUILDING${headingNote}

The story is oil against gold. Crude gained and gold fell.

## The Market Is Saying

Crude rose **2.1%** to **$80** a barrel. Gold fell **0.98%**. The premium for oil is clear.

## Historical Context

In past episodes crude has held its gains. ${extra}

## What Kills It

A calmer headline would weaken the story.

## Who Is Affected

- **Businesses:** A paint maker pays more for solvents.
- **Investors:** MCX crude traders watch ₹7,490.
- **Consumers:** Fuel follows the fortnightly cycle.

**Edge of the Day:** WTI above $81 would show the move is holding.

**Tomorrow:** The rig count at 10:30 pm IST. More rigs ease supply worry.

[Related: MCX Lot Sizes Guide](/learn/mcx-lot-sizes)
`

describe('narrativeOf', () => {
  it('keeps only the model-written part, without the injected lines, table or related link', () => {
    const n = narrativeOf(brief())
    expect(n.startsWith('## Macro Thread')).toBe(true)
    expect(n).not.toMatch(/Price Bridge|Yesterday's Edge|Related:|MCX Gold ₹/)
    expect(n).toMatch(/Tomorrow:\*\* The rig count/)
  })
  it('is null when there is no Macro Thread', () => {
    expect(narrativeOf('---\ntitle: "x"\n---\n\nJust text.')).toBeNull()
  })
})

describe('sectionsOf', () => {
  const s = sectionsOf(brief())
  it('names every section, the day-specific one as Narrative', () => {
    expect(s.map((x) => x.key)).toEqual(EXPECTED_SECTIONS)
  })
  it('excludes headings and the Edge / Tomorrow labels from the words', () => {
    const edge = s.find((x) => x.key === 'Edge of the Day')
    expect(edge.text).toBe('WTI above $81 would show the move is holding.')
    expect(edge.words).toBe(9)
  })
  it('counts the bullets of Who Is Affected', () => {
    const who = s.find((x) => x.key === 'Who Is Affected')
    expect(who.words).toBeGreaterThan(15)
  })
})

describe('edgeCheck', () => {
  it('measures the distance in the direction the edge asks about', () => {
    expect(edgeCheck(brief(), SNAPSHOT)).toMatchObject({ present: true, metric: 'WTI', distancePct: 1.3, ok: true })
    const below = brief({ edge: 'edgeMetric: "WTI"\nedgeLevel: 79\nedgeCondition: "below"' })
    expect(edgeCheck(below, SNAPSHOT)).toMatchObject({ distancePct: 1.3, ok: true })
  })
  it('fails a level equal to the live price and a level on the wrong side', () => {
    const same = brief({ edge: 'edgeMetric: "WTI"\nedgeLevel: 80\nedgeCondition: "above"' })
    expect(edgeCheck(same, SNAPSHOT)).toMatchObject({ distancePct: 0, ok: false })
    const wrongSide = brief({ edge: 'edgeMetric: "WTI"\nedgeLevel: 79\nedgeCondition: "above"' })
    expect(edgeCheck(wrongSide, SNAPSHOT)).toMatchObject({ distancePct: -1.2, ok: false })
  })
  it('does not round 0.95% up into a pass', () => {
    const near = brief({ edge: 'edgeMetric: "WTI"\nedgeLevel: 80.76\nedgeCondition: "above"' })
    expect(edgeCheck(near, SNAPSHOT)).toMatchObject({ distancePct: 1, ok: false })
    const enough = brief({ edge: 'edgeMetric: "WTI"\nedgeLevel: 80.8\nedgeCondition: "above"' })
    expect(edgeCheck(enough, SNAPSHOT)).toMatchObject({ distancePct: 1, ok: true })
  })
  it('reports missing fields and an unknown metric without guessing', () => {
    expect(edgeCheck(brief({ edge: '' }), SNAPSHOT)).toEqual({ present: false })
    const unknown = brief({ edge: 'edgeMetric: "NOPE"\nedgeLevel: 5\nedgeCondition: "above"' })
    expect(edgeCheck(unknown, SNAPSHOT)).toMatchObject({ present: true, price: null, distancePct: null, ok: null })
  })
})

describe('briefMetrics', () => {
  const m = briefMetrics(brief(), { snapshot: SNAPSHOT, budgets: V6_BUDGETS })
  it('counts sentences of the model-written sections only', () => {
    // 3 macro + 2 narrative + 3 market + 1 historical + 1 kills + 3 bullets + 1 edge + 2 tomorrow
    expect(m.sentences).toBe(16)
    expect(m.words).toBeGreaterThan(80)
    expect(m.words).toBeLessThan(140)
    expect(m.title).toBe('Crude Climbs While Gold Slips')
  })
  it('finds no missing sections and no heading annotations in a clean brief', () => {
    expect(m.missingSections).toEqual([])
    expect(m.headingAnnotations).toEqual([])
    expect(m.contraryRead).toBe(0)
  })
  it('flags a "(max N words)" note copied into a heading', () => {
    const bad = briefMetrics(brief({ headingNote: '  (max 60 words)' }))
    expect(bad.headingAnnotations).toHaveLength(2)
  })
  it('reports a missing section', () => {
    const noKills = brief().replace('## What Kills It\n\nA calmer headline would weaken the story.\n\n', '')
    expect(briefMetrics(noKills).missingSections).toEqual(['What Kills It'])
  })
  it('measures sentence length against the v6 caps', () => {
    const long = Array(30).fill('word').join(' ') + '.'
    const x = briefMetrics(brief({ macro: `${long} Short one. Another short one.` }))
    expect(x.maxSentenceWords).toBe(30)
    expect(x.pctOver22).toBeGreaterThan(0)
    expect(x.pctOver28).toBeGreaterThan(0)
    expect(m.pctOver28).toBe(0)
  })
  it('counts sentences with three or more figures', () => {
    const x = briefMetrics(brief({ macro: 'Gold fell 0.98% to ₹125,830 from ₹127,073. Oil rose.' }))
    expect(x.sentencesOver2Figures).toBe(1)
  })
  it('detects a first sentence that leads with a figure', () => {
    expect(m.leadsWithFigure).toBe(false)
    expect(briefMetrics(brief({ macro: 'Crude surged to $80.67 a barrel. Fine.' })).leadsWithFigure).toBe(true)
  })
  it('counts the banned boilerplate and terms reused across sections', () => {
    const x = briefMetrics(brief({ macro: 'Oil rose. The contrary read is simple.', extra: 'The twist worth watching is the premium.' }))
    expect(x.contraryRead).toBe(2)
    expect(x.reusedTerms).toEqual([{ term: 'premium', sections: 2 }])
  })
  it('applies budgets only when given and flags sections over them', () => {
    expect(m.sections.find((s) => s.key === 'Edge of the Day')).toMatchObject({ budget: 35, over: false })
    const noBudget = briefMetrics(brief())
    expect(noBudget.sections.every((s) => s.budget === null && s.over === false)).toBe(true)
    const wordy = briefMetrics(brief({ macro: Array(70).fill('word').join(' ') + '.' }), { budgets: V6_BUDGETS })
    expect(wordy.sections.find((s) => s.key === 'Macro Thread').over).toBe(true)
  })
})

describe('referenceFromMetrics', () => {
  it('takes medians and is empty-safe', () => {
    const r = referenceFromMetrics([
      { words: 900, avgSentenceWords: 30, pctOver22: 80, maxSentenceWords: 60, sentencesOver2Figures: 4 },
      { words: 1000, avgSentenceWords: 34, pctOver22: 90, maxSentenceWords: 70, sentencesOver2Figures: 6 },
      { words: 1100, avgSentenceWords: 32, pctOver22: 85, maxSentenceWords: 65, sentencesOver2Figures: 5 },
    ])
    expect(r).toEqual({ n: 3, medianWords: 1000, medianAvgSentenceWords: 32, medianPctOver22: 85, medianMaxSentenceWords: 65, medianSentencesOver2Figures: 5 })
    expect(referenceFromMetrics([]).medianWords).toBeNull()
  })
})

describe('draftVerdict', () => {
  const ok = { draftPath: 'x.mdx', generateExit: 0, gateExit: 0, lintExit: 0 }
  it('passes only when both the gate and the lint pass', () => {
    expect(draftVerdict(ok)).toBe('PASS')
    expect(draftVerdict({ ...ok, gateExit: 1 })).toBe('BLOCKED by gate')
    expect(draftVerdict({ ...ok, lintExit: 1 })).toBe('BLOCKED by lint')
    expect(draftVerdict({ ...ok, gateExit: 1, lintExit: 1 })).toBe('BLOCKED by gate and lint')
  })
  it('separates a broken check from a content rejection', () => {
    expect(draftVerdict({ ...ok, gateExit: 2 })).toBe('GATE OR LINT COULD NOT RUN')
    expect(draftVerdict({ ...ok, lintExit: 2 })).toBe('GATE OR LINT COULD NOT RUN')
  })
  it('explains a missing draft or a gate that did not run', () => {
    expect(draftVerdict({ draftPath: null, generateExit: 1 })).toBe('NO DRAFT (generator exit 1)')
    expect(draftVerdict({ draftPath: null, generateExit: 0 })).toBe('NO DRAFT (generator wrote no file)')
    expect(draftVerdict({ ...ok, gateExit: null })).toBe('gate did not run')
  })
})

describe('headline', () => {
  it('counts v6 passes and names the control result', () => {
    const drafts = [
      { prompt: 'v5', verdict: 'PASS' },
      { prompt: 'v6', verdict: 'PASS' },
      { prompt: 'v6', verdict: 'BLOCKED by gate' },
      { prompt: 'v6', verdict: 'PASS' },
    ]
    expect(headline({ snapshotExit: 0, drafts })).toBe('v6: 2 of 3 drafts passed gate and lint; v5 control: passed')
  })
  it('puts the snapshot cause first', () => {
    expect(headline({ snapshotExit: 3, drafts: [] })).toMatch(/Kite session expired/)
    expect(headline({ snapshotExit: 1, drafts: [] })).toMatch(/snapshot failed \(exit 1\)/)
    expect(headline({ snapshotExit: 0, drafts: [] })).toMatch(/did not produce any/)
  })
})

describe('renderSummary', () => {
  const mk = (prompt, label, verdict, mdx) => ({
    label, prompt, verdict, generateExit: 0, gateExit: verdict === 'PASS' ? 0 : 1, lintExit: 0,
    gateIssues: verdict === 'PASS' ? [] : [{ code: 'NUMBER', text: '"₹471" not within 15% of any snapshot value' }],
    lintIssues: [],
    metrics: briefMetrics(mdx, { snapshot: SNAPSHOT, budgets: prompt === 'v6' ? V6_BUDGETS : null }),
  })
  const p = {
    edition: 170, dateIST: '2026-12-18', startedAtIST: '18 Dec 12:30 IST', snapshotExit: 0,
    promptHashes: { v6: 'aaaaaaaaaaaa', v5: 'bbbbbbbbbbbb' },
    live: briefMetrics(brief(), { snapshot: SNAPSHOT }),
    reference: { n: 5, medianWords: 950, medianAvgSentenceWords: 33, medianPctOver22: 85, medianMaxSentenceWords: 60, medianSentencesOver2Figures: 5 },
    drafts: [mk('v5', 'v5 control', 'PASS', brief()), mk('v6', 'v6 #1', 'BLOCKED by gate', brief({ macro: 'Gold fell. Oil rose.' }))],
  }
  const md = renderSummary(p)
  it('leads with the headline and says nothing is published', () => {
    expect(md).toMatch(/\*\*v6: 0 of 1 drafts passed gate and lint; v5 control: passed\*\*/)
    expect(md).toMatch(/Publishes nothing/)
  })
  it('shows the live brief, each draft and the reference side by side', () => {
    expect(md).toMatch(/Live #170 \(v5\)/)
    expect(md).toMatch(/\| Words \|/)
    expect(md).toMatch(/Median of last 5 published/)
    expect(md).toMatch(/Section words against the v6 budget/)
  })
  it('lists gate issues under the draft they belong to', () => {
    expect(md).toMatch(/\*\*v6 #1\*\*\n- gate `NUMBER`: "₹471"/)
  })
  it('never contains a draft body', () => {
    expect(md).not.toMatch(/supply worries grew|fortnightly cycle|paint maker/)
  })
  it('keeps a pipe in a title from breaking a table', () => {
    const q = structuredClone(p)
    q.drafts[0].metrics.title = 'Gold | Silver'
    expect(renderSummary(q)).toMatch(/Gold \\\| Silver/)
  })
  it('says when the run stopped early', () => {
    expect(renderSummary({ ...p, fatal: 'could not restore data/story-arcs.json (git exit 1)' })).toMatch(/\*\*Stopped early:\*\* could not restore/)
    expect(md).not.toMatch(/Stopped early/)
  })
  it('renders without drafts', () => {
    const md2 = renderSummary({ edition: 170, snapshotExit: 3, drafts: [] })
    expect(md2).toMatch(/Kite session expired/)
    expect(md2).not.toMatch(/Readability/)
  })
})

describe('scratch flag', () => {
  it('is the variable only the dry-run workflow sets', () => {
    expect(BRIEF_SCRATCH_FLAG).toBe('BRIEF_DRYRUN_SCRATCH')
  })
})

describe('liveVersionOk', () => {
  it('accepts the expected live version', () => {
    expect(liveVersionOk("const PROMPT_VERSION = 'brief_v6'\n", 'brief_v6')).toEqual({ ok: true })
  })
  it('refuses a different live version and names both', () => {
    const r = liveVersionOk("const PROMPT_VERSION = 'brief_v7'\n", 'brief_v6')
    expect(r.ok).toBe(false)
    expect(r.reason).toContain('brief_v7')
    expect(r.reason).toContain('brief_v6')
  })
  it('refuses when the constant cannot be found', () => {
    expect(liveVersionOk('nothing here', 'brief_v6').ok).toBe(false)
  })
  it('matches the real generator today', () => {
    const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'generate-brief.js'), 'utf8')
    expect(liveVersionOk(src, 'brief_v6')).toEqual({ ok: true })
  })
})
