/**
 * scripts/lib/dutyFactsCheck.mjs — gold/silver import-duty facts conformance.
 *
 * data/commodity-constants.json is the single source of truth for the
 * gold/silver duty factor and its BCD/AIDC split (see docs/DUTY-CLAIMS-AUDIT-
 * 2026-12.md). Generated text kept re-stating the pre-13-May-2026 structure
 * ("1.12 multiplier = 6% BCD + 3% AIDC + 3% GST"), copied from stale knowledge
 * files, and it spread to ~66 articles. This is the backstop: a pure function
 * that flags a gold/silver duty statement that disagrees with the constants.
 *
 * Deliberately narrow (see the unit tests for exactly what fires):
 *   - only sentences that mention gold or silver AND duty/customs/parity words
 *   - a stated multiplier/factor (1.xx) that is not the constants' factor
 *   - a stated "X% BCD" / "X% AIDC" / "BCD at X%" that is not the constants'
 *     rate, unless the sentence is plainly describing a past change
 *     ("cut from 15% to 6%") AND does not claim to be current ("currently")
 *   - hypothetical shifts ("multiplier shifts from 1.1435 to 1.1535") are fine
 * It does not try to judge history, rupee-per-point rules of thumb, or other
 * commodities' duty. Excuse a genuine exception with `(analysis)` like G-07.
 */

import fs from 'node:fs'
import path from 'node:path'

/** Reads data/commodity-constants.json (the one source for gold/silver duty). Throws if unreadable. */
export function loadDutyConstants(root = process.cwd()) {
  return JSON.parse(fs.readFileSync(path.join(root, 'data/commodity-constants.json'), 'utf8'))
}

const ANALYSIS_MARKER = /\(analysis\)|<!--\s*analysis\s*-->/i
const HAS_METAL   = /\b(gold|silver)\b/i
const HAS_DUTY    = /\b(duty|customs|BCD|AIDC|cess|multiplier|factor|import parity)\b/i
const HAS_SILVER_ONLY = (s) => /\bsilver\b/i.test(s) && !/\bgold\b/i.test(s)
const OTHER_METAL = /\b(copper|zinc|alumin(?:ium|um)|lead|nickel|crude|natural gas|natgas)\b/i
const HYPOTHETICAL = /\b(shifts?|raises?|raised by|cuts? (?:the )?duty|hikes? (?:the )?duty|rises?|if the government|say from)\b/i
const PAST_CUE    = /\b(from|cut|cuts|raised|hiked?|reduc\w*|previously|earlier|prior|was|were|until|before|lowered|rolled back)\b/i
const CURRENT_CUE = /\b(currently|current|now|today|at present|since 13 May 2026)\b/i

const FACTOR_RE = new RegExp(
  String.raw`(?:(?:multiplier|factor|×|x)\s*(?:(?:of|is|at)\s+|=\s*|≈\s*)?(1\.\d{2,4})(?![\d%])|(1\.\d{2,4})(?![\d%])\s*(?:duty\s+)?(?:multiplier|factor))`,
  'gi',
)
const RATE_RES = [
  // "10% BCD", "6% Basic Customs Duty", "4.35% AIDC", "3% Agriculture Infrastructure ... Cess"
  { re: /(\d+(?:\.\d+)?)\s*%\s*(?:\(BCD\)\s*)?(Basic Customs Duty|customs duty|BCD)\b(?!\s+(?:change|move|shift|hike|cut|rise|increase|decrease|reduction))/gi, kind: 'bcd' },
  { re: /(\d+(?:\.\d+)?)\s*%\s*(?:\(AIDC\)\s*)?(AIDC|Agriculture Infrastructure)\b(?!\s+(?:change|move|shift|hike|cut|rise|increase|decrease|reduction))/gi, kind: 'aidc' },
  // "BCD at 6%", "customs duty currently sits at 6%"
  { re: /\b(?:BCD|customs duty)\b(?:(?!GST)[^.\n%()]){0,40}?\b(?:at|stands at|sits at|is)\s+(\d+(?:\.\d+)?)\s*%/gi, kind: 'bcd', group: 1 },
]

function sentences(text) {
  return text.split(/(?<=[.!?])\s+(?=[A-Z*#\-|>(])|\n+/).map((s) => s.trim()).filter(Boolean)
}

/**
 * @param {string} text  article/brief/research body (frontmatter not required)
 * @param {{gold?: {importDutyFactorEffective?: number, importDutyBcdPct?: number, importDutyAidcPct?: number},
 *          silver?: {importDutyFactor?: number, importDutyBcdPct?: number, importDutyAidcPct?: number}}} constants
 * @returns {string[]} issue messages, empty if clean
 */
export function checkDutyFacts(text, constants) {
  const issues = []
  const gold = constants?.gold ?? {}
  const silver = constants?.silver ?? {}
  const expFactor = (ctx) => (HAS_SILVER_ONLY(ctx) ? silver.importDutyFactor : gold.importDutyFactorEffective)
  const expPct = (ctx, kind) => {
    const c = HAS_SILVER_ONLY(ctx) ? silver : gold
    return kind === 'aidc' ? c.importDutyAidcPct : c.importDutyBcdPct
  }
  const all = sentences(text)
  for (let i = 0; i < all.length; i++) {
    const s = all[i]
    // The metal is often named in the formula sentence just before the one that
    // explains the multiplier ("The 1.12 multiplier reflects ..."), so look one
    // sentence back — unless this sentence is about a different commodity.
    const ctx = `${all[i - 1] ?? ''} ${s}`
    if (!HAS_METAL.test(ctx) || !HAS_DUTY.test(s)) continue
    if (OTHER_METAL.test(s) && !HAS_METAL.test(s)) continue
    // Base-metal import-cost lines convert $/lb to $/kg (x 2.2046); gold/silver use 31.1035 g/oz.
    if (/2\.2046|\/\s*lb\b/i.test(s)) continue
    // An explicit (analysis) marker on this or the next sentence excuses it.
    if (ANALYSIS_MARKER.test(s) || ANALYSIS_MARKER.test(all[i + 1] ?? '')) continue
    if (!HYPOTHETICAL.test(s)) {
      const exp = expFactor(ctx)
      if (typeof exp === 'number') {
        for (const m of s.matchAll(FACTOR_RE)) {
          const v = parseFloat(m[1] ?? m[2])
          if (v >= 1.05 && v <= 1.25 && Math.abs(v - exp) > 0.0005) {
            issues.push(`DUTY: stated duty factor ${v} does not match data/commodity-constants.json (${exp}) — "${s.slice(0, 140)}"`)
          }
        }
      }
    }
    const historical = PAST_CUE.test(s) && !CURRENT_CUE.test(s)
    if (historical) continue
    for (const { re, kind, group } of RATE_RES) {
      for (const m of s.matchAll(re)) {
        const v = parseFloat(m[group ?? 1])
        if (/\b(?:each|every|per|any|a)\s*$/i.test(s.slice(Math.max(0, m.index - 12), m.index))) continue // a per-point delta, not a rate
        const k = group ? kind : (/aidc|agriculture/i.test(m[2]) ? 'aidc' : 'bcd')
        const exp = expPct(ctx, k)
        // A bare "customs duty" (not "basic") may legitimately state the total
        // customs rate, BCD + AIDC (e.g. "about 14.35% customs duty").
        const c = HAS_SILVER_ONLY(ctx) ? silver : gold
        const total = typeof c.importDutyBcdPct === 'number' && typeof c.importDutyAidcPct === 'number' ? c.importDutyBcdPct + c.importDutyAidcPct : null
        const plainCustoms = !group && /^customs duty$/i.test(m[2])
        if (plainCustoms && total !== null && Math.abs(v - total) < 0.001) continue
        if (typeof exp === 'number' && Math.abs(v - exp) > 0.001) {
          issues.push(`DUTY: stated ${k.toUpperCase()} ${v}% does not match data/commodity-constants.json (${exp}%) — "${s.slice(0, 140)}"`)
        }
      }
    }
  }
  return issues
}
