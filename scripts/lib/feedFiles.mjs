/**
 * scripts/lib/feedFiles.mjs — what the feed reads and writes in the repo.
 * No Redis: today's alerts are read from the published files, and
 * data/feed-log.jsonl records what was published or blocked and why.
 */

import fs from 'node:fs'
import path from 'node:path'
import { istDate } from './mcxSession.js'
import { stampArticle, todaysArticles } from './flashMoves.mjs'
import { postTitle } from './feedPost.mjs'
import { FEED_COMMODITIES, MAX_SNAPSHOT_AGE_MIN, isFresh } from './feedFacts.mjs'

const ARTICLES = 'content/articles'
const LOG = 'data/feed-log.jsonl'
// 60 sessions to compare with, plus holidays and days left out.
const HISTORY_FILES = 100

/** Everything runFeed() needs, from the files of a checkout. */
export function loadInput(root, now) {
  const readJSON = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'))
  const today = fs.readdirSync(path.join(root, ARTICLES)).filter(f => f.startsWith(istDate(now)))
  const history = fs.readdirSync(path.join(root, 'data/history'))
    .filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort()
    .slice(-HISTORY_FILES)
  return {
    now,
    snapshot: readJSON('data/market-snapshot.json'),
    articles: todaysArticles(today.map(f => fs.readFileSync(path.join(root, ARTICLES, f), 'utf8')), now),
    history: history.map(f => ({ date: f.slice(0, 10), snapshot: readJSON(`data/history/${f}`) })),
    contracts: readJSON('data/kite-instruments.json'),
    expiries: readJSON('data/contract-expiries.json'),
    events: readJSON('data/event-map.json').events,
    constants: readJSON('data/commodity-constants.json'),
  }
}

/**
 * Save the last live MCX prices for when Kite is down: read by fetch-snapshot.mjs,
 * lib/prices.ts and three learn pages. Only the hourly job may do this. The brief jobs
 * also run fetch-snapshot.mjs but don't commit this file, and a changed file they don't
 * commit stops the brief from being pushed when another job pushes first.
 * @returns {boolean} false when there was no live price to save
 */
export function saveLastPrices(root, now) {
  const { generatedAt, instruments } = JSON.parse(fs.readFileSync(path.join(root, 'data/market-snapshot.json'), 'utf8'))
  // After a failed fetch the file still holds an earlier run's prices.
  if (!isFresh(generatedAt, now, MAX_SNAPSHOT_AGE_MIN)) return false
  const out = { ts: generatedAt }
  let live = 0
  for (const { key, mcxKey } of FEED_COMMODITIES) {
    const q = instruments[mcxKey]
    const ok = q?.price > 0 && !q.stale && q.asOf
    if (ok) live++
    out[key] = ok ? q.price : null
    out[`${key}Pct`] = ok ? q.changePct : 0
  }
  if (!live) return false
  fs.writeFileSync(path.join(root, 'data/mcx-last-prices.json'), JSON.stringify(out, null, 2), 'utf8')
  return true
}

function appendLog(root, entries) {
  fs.appendFileSync(path.join(root, LOG), entries.map(e => `${JSON.stringify(e)}\n`).join(''), 'utf8')
}

/** Write the alert to the feed and log it. Returns its slug. */
export function publishPost(root, post, now) {
  const title = postTitle(post.facts)
  const slug = `${istDate(now)}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}`
  const file = path.join(root, ARTICLES, `${slug}.mdx`)
  if (fs.existsSync(file)) throw new Error(`Alert already exists: ${file}`)
  fs.writeFileSync(file, stampArticle(post.mdx, { move: post, now }), 'utf8')
  fs.writeFileSync(path.join(root, 'data/last-article-title.txt'), title, 'utf8')
  appendLog(root, [{ at: now.toISOString(), key: post.key, pct: post.pct, result: 'published', slug }])
  return slug
}

/** Blocked moves the owner has not been told about today: one message per commodity per day. */
export function notYetReported(root, blocked, now) {
  const file = path.join(root, LOG)
  const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : []
  const told = new Set(lines.map(l => JSON.parse(l))
    .filter(l => l.result === 'blocked' && istDate(new Date(l.at)) === istDate(now))
    .map(l => l.key))
  return blocked.filter(b => !told.has(b.key))
}

export function logBlocked(root, blocked, now) {
  appendLog(root, blocked.map(({ key, pct, reasons }) => ({ at: now.toISOString(), key, pct, result: 'blocked', reasons })))
}
