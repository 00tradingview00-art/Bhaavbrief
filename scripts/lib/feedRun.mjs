/**
 * scripts/lib/feedRun.mjs — one run of the feed: which move to write about, and
 * which moves were blocked and why. Reads no files and sends nothing, so past
 * days can be replayed through exactly the code that publishes.
 */

import { FEED_COMMODITIES, buildFacts, checkSources, closeMoves } from './feedFacts.mjs'
import { writePost } from './feedPost.mjs'
import { checkPost } from './feedCheck.mjs'
import { newMoves, publishBlock } from './flashMoves.mjs'

/**
 * @param {{
 *   snapshot: object, now: Date,
 *   articles: {at: Date, key: string | null, pct: number | null}[],
 *   history: {date: string, snapshot: object}[],
 *   contracts: Record<string, {expiry?: string}>,
 *   expiries: Record<string, string[]>,
 *   events: object[], constants: object,
 * }} input
 * @returns {{post: {key: string, pct: number, mdx: string, facts: object} | null, blocked: {key: string, name: string, pct: number, reasons: string[]}[], waiting: string | null}}
 */
export function runFeed({ snapshot, now, articles, history, contracts, expiries, events, constants }) {
  const blocked = []
  const ready = []
  for (const commodity of FEED_COMMODITIES) {
    const expiry = contracts[commodity.key]?.expiry
    const sources = checkSources(commodity, snapshot, { now, expiry })
    if (sources.status === 'blocked') blocked.push({ key: commodity.key, name: commodity.name, pct: sources.pct, reasons: sources.reasons })
    if (sources.status === 'ok') ready.push({ key: commodity.key, pct: sources.pct, commodity, expiry, sources })
  }

  const waiting = publishBlock(articles, now)
  if (waiting) return { post: null, blocked, waiting }

  const fresh = newMoves(ready, articles).sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct))
  for (const { key, pct, commodity, expiry, sources } of fresh) {
    const moves = closeMoves(history, commodity.mcxKey, expiries[key])
    const facts = buildFacts(commodity, snapshot, { now, expiry, sources, moves, events, constants })
    const mdx = writePost(facts, now)
    const issues = checkPost(mdx, facts)
    if (!issues.length) return { post: { key, pct, mdx, facts }, blocked, waiting: null }
    blocked.push({ key, name: commodity.name, pct, reasons: issues })
  }
  return { post: null, blocked, waiting: null }
}
