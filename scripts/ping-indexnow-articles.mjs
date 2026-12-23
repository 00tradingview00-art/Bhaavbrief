#!/usr/bin/env node
/**
 * Usage: node scripts/ping-indexnow-articles.mjs content/articles/<file>.mdx [...]
 *
 * Run by .github/workflows/indexnow-articles.yml with the article files added
 * since the publishing run started. Always exits 0: a failed ping must never
 * alert or fail anything.
 */
import { pingIndexNow } from './lib/indexNow.mjs'
import { articleUrlsFromFiles, pingArticlesWhenLive } from './lib/indexNowArticles.mjs'

const urls = articleUrlsFromFiles(process.argv.slice(2))
if (!urls.length) {
  console.log('[indexnow] no new articles')
  process.exit(0)
}

const { pinged, notLive } = await pingArticlesWhenLive({
  urls,
  ping: (list) => pingIndexNow(list),
  fetchStatus: async (url) => (await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(10000) })).status,
  log: (m) => console.log(m),
})
console.log(`[indexnow] pinged ${pinged.length}, not live ${notLive.length}`)
process.exit(0)
