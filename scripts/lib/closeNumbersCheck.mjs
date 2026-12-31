/**
 * scripts/lib/closeNumbersCheck.mjs — publish-gate check for the evening
 * brief: every rupee, dollar and % figure must be exactly one of the numbers
 * in the snapshot or the day's high and low, for a commodity named on that
 * line. The general NUMBER check allows 15% either way, which is too loose to
 * catch a previous close of 7,225 printed for 7,433.
 */

const NAMES = [
  [/\bCOMEX gold\b/gi, 'COMEX_GOLD'], [/\bCOMEX silver\b/gi, 'COMEX_SILVER'], [/\bCOMEX copper\b/gi, 'COMEX_COPPER'],
  [/\bWTI(?: crude)?\b/gi, 'WTI'], [/\bHenry Hub(?: gas)?\b/gi, 'HENRY_HUB'], [/\b(?:US dollar|rupee|USD\/INR)\b/gi, 'USDINR'],
  [/\bgold\b/gi, 'MCX_GOLD'], [/\bsilver\b/gi, 'MCX_SILVER'], [/\bcrude\b/gi, 'MCX_CRUDE'], [/\bcopper\b/gi, 'MCX_COPPER'], [/\bnatural gas\b/gi, 'MCX_NATGAS'],
]
const NUM = '(\\d[\\d,]*(?:\\.\\d+)?)'

// Matches at the precision the text prints: "2.93%" fits 2.9329, not 2.94.
function fits(printed, values) {
  const n = Number(printed.replace(/,/g, ''))
  const decimals = printed.split('.')[1]?.length ?? 0
  return values.some(v => Number.isFinite(v) && Math.abs(Math.abs(v) - n) <= 0.5 * 10 ** -decimals + 1e-9)
}

/**
 * @param {string} mdx  the whole file, title and description included
 * @param {Record<string, object>} instruments  snapshot.instruments
 * @param {Record<string, {dayHigh?: number, dayLow?: number}>} ranges
 * @returns {string[]} issues, empty when every figure is right
 */
export function checkCloseNumbers(mdx, instruments, ranges = {}) {
  const issues = []
  let topic = []
  for (const raw of mdx.split('\n')) {
    const line = raw.replace(/\*\*/g, '')
    let rest = line
    const named = []
    for (const [re, key] of NAMES) {
      if (rest.match(re)) { named.push(key); rest = rest.replace(re, ' ') }
    }
    if (named.length) topic = named
    const insts = topic.map(key => ({ ...instruments[key], ...ranges[key], isMcx: key.startsWith('MCX_') || key === 'USDINR' }))
    const prices = inr => insts.filter(i => i.isMcx === inr).flatMap(i => [i.price, i.prevClose, i.price - i.prevClose, i.dayHigh, i.dayLow, i.dayHigh - i.dayLow])
    const pcts = insts.map(i => i.changePct)

    let text = line
    const take = (re, values) => {
      text = text.replace(re, (whole, n) => {
        if (!fits(n, values)) issues.push(`CLOSE-NUMBER: "${whole.trim()}" is not a checked figure for ${topic.join(', ') || 'any commodity'}: "${line.trim().slice(0, 90)}"`)
        return ' '
      })
    }
    take(new RegExp(`\\bup ${NUM}\\s?%`, 'gi'), pcts.filter(p => p > 0))
    take(new RegExp(`\\bdown ${NUM}\\s?%`, 'gi'), pcts.filter(p => p < 0))
    take(new RegExp(`${NUM}\\s?%`, 'g'), pcts)
    take(new RegExp(`(?:₹|Rs\\.?\\s?)\\s?${NUM}`, 'g'), prices(true))
    take(new RegExp(`\\$\\s?${NUM}`, 'g'), prices(false))
  }
  return issues
}
