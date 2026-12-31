import { test, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Runs the real gate on real figures at a fixed time. The AI check has no key
// here, so the exit code is always 2; the issue lines are what is tested.
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

function gate({ at, text, date }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evening-gate-'))
  const clock = `const t=${Date.parse(at)},D=Date;globalThis.Date=class extends D{constructor(...a){a.length?super(...a):super(t)}static now(){return t}}`
  fs.writeFileSync(path.join(dir, 'market-snapshot.json'), JSON.stringify({
    generatedAt: at, derived: {}, warnings: [],
    // 29 December 2026: gold traded from 1,23,573 to 1,25,689.
    instruments: {
      MCX_GOLD: { price: 123690, prevClose: 124591, changePct: -0.7232 },
      USDINR: { price: 93.84, prevClose: 93.9, changePct: -0.0639 },
    },
  }))
  fs.writeFileSync(path.join(dir, 'brief-technicals.json'), JSON.stringify({ MCX_GOLD: { dayHigh: 125689, dayLow: 123573 } }))
  fs.writeFileSync(path.join(dir, 'brief.mdx'), `---\ntitle: "MCX close"\ndate: "x"\nedition: "evening-brief"\n---\n\n${date}\n\n${text}\n`)
  try {
    return spawnSync('node', [
      '--import', `data:text/javascript,${encodeURIComponent(clock)}`,
      path.join(ROOT, 'scripts/validate-brief.mjs'), path.join(dir, 'market-snapshot.json'), path.join(dir, 'brief.mdx'), 'evening-close',
    ], { cwd: dir, encoding: 'utf8', env: { ...process.env, ANTHROPIC_API_KEY: '', GATE_LOG_PATH: path.join(dir, 'log.jsonl') } }).stdout
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const LATE = '2026-12-29T21:54:00.000Z' // 3:24 AM IST on the 30th

test('accepts the true day range, which it used to reject', () => {
  expect(gate({ at: LATE, date: 'December 2026', text: 'MCX Gold had a range of ₹2,116.' })).not.toMatch(/NUMBER:|CLOSE-NUMBER:/)
})

test('rejects a number that is close but wrong', () => {
  expect(gate({ at: LATE, date: 'December 2026', text: 'MCX Gold had a range of ₹1,979.' })).toContain('CLOSE-NUMBER: "₹1,979"')
})

test('judges a brief written after midnight by its own session', () => {
  const newYear = { at: '2026-12-31T21:34:00.000Z', text: 'MCX Gold is little changed.' } // 3:04 AM IST on 1 January
  expect(gate({ ...newYear, date: '31 December 2026' })).not.toContain('DATE:')
  expect(gate({ ...newYear, date: '1 January 2027' })).toContain('DATE:')
})
