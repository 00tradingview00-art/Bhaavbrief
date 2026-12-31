/**
 * BhaavBrief Intelligence Engine — publishes price alerts to the feed.
 *
 * Runs hourly while MCX is open, right after scripts/fetch-snapshot.mjs
 * (.github/workflows/intelligence-engine.yml). It is OFF unless FEED_ENABLED is
 * exactly "true", so turning the hourly job on does not turn the feed on.
 *
 *   1. Read data/market-snapshot.json. This script fetches no prices itself.
 *   2. Find MCX moves of 2% or more that a second source supports (lib/feedFacts.mjs).
 *   3. Write the alert from those facts. No AI writes any of it (lib/feedPost.mjs).
 *   4. Check the finished text against the same facts (lib/feedCheck.mjs).
 *   5. Publish it, or block it and email the owner once per commodity per day.
 *
 * Nothing here uses Redis. Limits are read from the published alerts, and
 * data/feed-log.jsonl records what was published or blocked and why.
 *
 * Usage: node scripts/intelligence-engine.js [--dry-run]
 *   --dry-run prints the result, writes no file and sends no email.
 */

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isMcxOpen } from './lib/mcxSession.js'
import { runFeed } from './lib/feedRun.mjs'
import { loadInput, publishPost, notYetReported, logBlocked, saveLastPrices } from './lib/feedFiles.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

const escapeHtml = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Throws if the email can't be sent, which fails the job: a blocked alert that
// nobody hears about is how the feed stayed wrong for months.
async function emailOwner(blocked) {
  const { BREVO_API_KEY, SENDER_EMAIL, ALERT_EMAIL } = process.env
  if (!BREVO_API_KEY || !SENDER_EMAIL || !ALERT_EMAIL) throw new Error('Cannot email the owner: BREVO_API_KEY, SENDER_EMAIL or ALERT_EMAIL is not set')
  const items = blocked.map(b =>
    `<p><strong>${escapeHtml(b.name)} ${b.pct.toFixed(2)}%</strong></p><ul>${b.reasons.map(r => `<li>${escapeHtml(r)}</li>`).join('')}</ul>`)
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': BREVO_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sender: { name: 'BhaavBrief Feed', email: SENDER_EMAIL },
      to: [{ email: ALERT_EMAIL }],
      subject: `Alert not published: ${blocked.map(b => b.name).join(', ')}`,
      htmlContent: `<p>These moves did not pass the fact check, so nothing was published about them. There is nothing you need to do unless the same reason keeps coming back.</p>${items.join('')}`,
    }),
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) throw new Error(`Cannot email the owner: Brevo answered ${res.status}`)
}

async function main() {
  const now = new Date()
  const dryRun = process.argv.includes('--dry-run')
  console.log(`\nBhaavBrief Intelligence Engine — ${now.toISOString()}${dryRun ? ' (dry run)' : ''}\n`)

  if (!isMcxOpen(now)) {
    console.log('MCX is closed — nothing to do')
    return
  }
  // Before the feed's switch: the site needs these prices whether the feed is on or not.
  if (!dryRun) console.log(saveLastPrices(ROOT, now) ? 'Saved the last live MCX prices' : 'No live MCX prices to save')
  if (!dryRun && process.env.FEED_ENABLED !== 'true') {
    console.log('The feed is switched off (FEED_ENABLED is not "true")')
    return
  }

  const { post, blocked, waiting } = runFeed(loadInput(ROOT, now))
  if (waiting) console.log(waiting)
  for (const b of blocked) console.log(`BLOCKED ${b.name} ${b.pct.toFixed(2)}%: ${b.reasons.join(' ')}`)

  if (dryRun) {
    console.log(post ? `WOULD PUBLISH\n\n${post.mdx}` : 'Nothing to publish')
    return
  }

  console.log(post ? `Published: content/articles/${publishPost(ROOT, post, now)}.mdx` : 'Nothing to publish')

  const news = notYetReported(ROOT, blocked, now)
  if (news.length) {
    // Logged only after the email went out, so a failed email is tried again next run.
    await emailOwner(news)
    logBlocked(ROOT, news, now)
  }
}

main().catch(err => {
  console.error('Engine fatal error:', err)
  process.exit(1)
})
