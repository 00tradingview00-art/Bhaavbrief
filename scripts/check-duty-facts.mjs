#!/usr/bin/env node
/**
 * CI gate: published content dated on/after the current gold/silver duty
 * regime must not state a duty multiplier or BCD/AIDC rate that contradicts
 * data/commodity-constants.json (scripts/lib/dutyFactsCheck.mjs is the rule).
 *
 * Content dated before DUTY_REGIME_START is not checked: the old 6% / 15%
 * structures were correct when it was written.
 *
 * Exit 0 = clean. Exit 1 = at least one stale statement. Exit 2 = the check
 * itself could not run (unreadable constants file).
 *
 * To excuse a genuine exception, prefer an `(analysis)` marker in the text.
 * A whole post can be listed in KNOWN_EXCEPTIONS below, with the reason.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkDutyFacts, loadDutyConstants } from './lib/dutyFactsCheck.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// Customs Notifications 16 and 17/2026 took effect on this date.
const DUTY_REGIME_START = '2026-05-13'

const CONTENT_DIRS = ['content/articles', 'content/briefs', 'content/research', 'content/events']

// Exact file names only (not a whole class of posts), each with the reason.
const KNOWN_EXCEPTIONS = {
  '2026-06-02-hawk-scan-mcx-silver-20260602.mdx':
    'auto-generated hawk-scan quotes its own 1.15 silver multiplier; left unedited by decision (2026-12-17). New hawk-scans are blocked at generation by the engine.',
}

function postDate(file, text) {
  const fm = text.match(/^date:\s*["']?(\d{4}-\d{2}-\d{2})/m)
  return fm?.[1] ?? file.slice(0, 10)
}

let constants
try {
  constants = loadDutyConstants(ROOT)
} catch (e) {
  console.error(`GATE-INTERNAL-ERROR: could not read data/commodity-constants.json: ${e.message}`)
  process.exit(2)
}

let scanned = 0
let failures = 0
for (const dir of CONTENT_DIRS) {
  const abs = path.join(ROOT, dir)
  if (!fs.existsSync(abs)) continue
  for (const file of fs.readdirSync(abs).sort()) {
    if (!/\.mdx?$/.test(file)) continue
    const text = fs.readFileSync(path.join(abs, file), 'utf8')
    const date = postDate(file, text)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < DUTY_REGIME_START) continue
    if (KNOWN_EXCEPTIONS[file]) continue
    scanned++
    for (const issue of checkDutyFacts(text, constants)) {
      console.error(`FAIL: ${dir}/${file}: ${issue}`)
      failures++
    }
  }
}

if (failures > 0) {
  console.error(`\ncheck-duty-facts: ${failures} stale duty statement(s) in ${scanned} file(s) checked.`)
  process.exit(1)
}
console.log(`check-duty-facts: ${scanned} file(s) dated ${DUTY_REGIME_START} or later, all consistent with data/commodity-constants.json`)
