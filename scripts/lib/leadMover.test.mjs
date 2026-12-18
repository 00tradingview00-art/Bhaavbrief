import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { rankMovers, buildLeadMoverBlock } from './leadMover.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

describe('rankMovers', () => {
  it('orders by absolute size, not sign', () => {
    const r = rankMovers([['Gold', '-0.88'], ['Silver', '-1.48'], ['Crude', '0.24'], ['Copper', '1.1']])
    expect(r.map((m) => m.label)).toEqual(['Silver', 'Copper', 'Gold', 'Crude'])
  })

  it('drops missing and non-numeric moves', () => {
    const r = rankMovers([['Gold', null], ['Silver', undefined], ['Crude', 'N/A'], ['Copper', '0.5']])
    expect(r).toEqual([{ label: 'Copper', pct: 0.5 }])
  })
})

describe('buildLeadMoverBlock', () => {
  const mcx = [['MCX Gold', '-0.88'], ['MCX Silver', '-1.48'], ['MCX Crude', '-0.24'], ['MCX Copper', '-0.36'], ['MCX NatGas', '-0.66']]

  it('names the biggest MCX mover as the lead and lists the ranking in order', () => {
    const t = buildLeadMoverBlock({ mcx, global: [], preOpen: false })
    expect(t).toContain('LEAD MOVER = MCX Silver (-1.48%)')
    expect(t.indexOf('1. MCX Silver')).toBeLessThan(t.indexOf('2. MCX Gold'))
    expect(t).toContain('only source for "largest"')
  })

  it('prints a plus sign on a rise', () => {
    const t = buildLeadMoverBlock({ mcx: [['MCX Gold', '1.2']], global: [], preOpen: false })
    expect(t).toContain('LEAD MOVER = MCX Gold (+1.2%)')
  })

  it('before MCX has traded, ranks the international contracts instead', () => {
    const t = buildLeadMoverBlock({
      mcx: [['MCX Gold', '0'], ['MCX Silver', '0']],
      global: [['COMEX Gold', '-1.1'], ['Brent', '-2.5']],
      preOpen: true,
    })
    expect(t).toContain('LEAD MOVER = Brent (-2.5%)')
    expect(t).toContain('MCX has not traded yet')
    expect(t).not.toContain('MCX Gold')
  })

  it('says a near tie out loud', () => {
    const t = buildLeadMoverBlock({ mcx: [['MCX Gold', '-1.0'], ['MCX Silver', '-1.05']], global: [], preOpen: false })
    expect(t).toContain('within 0.1 percentage points')
  })

  it('with no usable moves, forbids any ranking claim', () => {
    const t = buildLeadMoverBlock({ mcx: [['MCX Gold', null]], global: [], preOpen: false })
    expect(t).toContain('unavailable')
    expect(t).not.toContain('LEAD MOVER')
  })
})

describe('prompt placeholders are all supplied by the generator', () => {
  // renderPromptTemplate throws on an unresolved placeholder, which would fail the whole brief at run time.
  const src = fs.readFileSync(path.join(ROOT, 'scripts/generate-brief.js'), 'utf8')
  const call = src.slice(src.indexOf('renderPromptTemplate(promptTemplate, {'))
  const supplied = new Set([...call.slice(0, call.indexOf('})')).matchAll(/^\s+([A-Z_]+):/gm)].map((m) => m[1]))

  for (const file of ['brief_v5.md', 'brief_v6.md']) {
    it(`${file}`, () => {
      const body = fs.readFileSync(path.join(ROOT, 'prompts', file), 'utf8').replace(/^<!--[\s\S]*?-->\n/, '')
      const used = [...new Set(body.match(/\{\{[A-Z_]+\}\}/g) ?? [])].map((p) => p.slice(2, -2))
      expect(used.filter((k) => !supplied.has(k))).toEqual([])
    })
  }
})
