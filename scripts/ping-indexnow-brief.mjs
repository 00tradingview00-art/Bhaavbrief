#!/usr/bin/env node
/**
 * Usage: node scripts/ping-indexnow-brief.mjs content/briefs/edition-NNN.mdx
 *
 * Pings IndexNow for a brief that has already been committed and deployed.
 * Always exits 0: a failed ping must never fail or alert a publish. The logic
 * and the reason it runs here and not in generate-brief.js are in
 * scripts/lib/indexNowBrief.mjs.
 */
import fs from 'node:fs'
import { pingIndexNow } from './lib/indexNow.mjs'
import { pingBriefIfLive } from './lib/indexNowBrief.mjs'

const file = process.argv[2]
if (!file || !fs.existsSync(file)) {
  console.warn(`[indexnow] brief file not found: ${file ?? '(no argument)'}`)
  process.exit(0)
}

const outcome = await pingBriefIfLive({
  mdx: fs.readFileSync(file, 'utf8'),
  ping: (url) => pingIndexNow([url]),
  fetchPage: async (url) => {
    const res = await fetch(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(10000) })
    return { status: res.status, body: await res.text() }
  },
  log: (m) => console.log(m),
})
console.log(`[indexnow] outcome: ${outcome}`)
process.exit(0)
