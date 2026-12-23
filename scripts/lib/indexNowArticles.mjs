/**
 * Pings IndexNow for newly published articles, once each page is live.
 * See scripts/lib/indexNow.mjs for why pinging exists. The morning brief has
 * its own helper (indexNowBrief.mjs) because its page needs a title check; an
 * article that is not deployed yet answers a plain 404, so the status is enough.
 *
 * Nothing here throws; a failed ping must never fail a publish.
 */

/** The article pages for a list of repo file paths. Anything else is ignored. */
export function articleUrlsFromFiles(files) {
  return files.flatMap((file) => {
    const slug = file.match(/^content\/articles\/([a-z0-9-]+)\.mdx$/)?.[1]
    return slug ? [`https://bhaavbrief.in/articles/${slug}`] : []
  })
}

/**
 * @param {object} p
 * @param {string[]} p.urls
 * @param {(urls: string[]) => Promise<{ok: boolean, status?: number}>} p.ping   pingIndexNow
 * @param {(url: string) => Promise<number>} p.fetchStatus   HTTP status of a GET
 * @param {(ms: number) => Promise<void>} [p.sleep]
 * @param {number} [p.attempts=20]   rounds of looking; the deploy takes a few minutes
 * @param {number} [p.delayMs=30000]
 * @param {(m: string) => void} [p.log]
 * @returns {Promise<{pinged: string[], notLive: string[]}>}
 */
export async function pingArticlesWhenLive({
  urls, ping, fetchStatus, sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  attempts = 20, delayMs = 30000, log = () => {},
}) {
  const live = []
  let waiting = [...urls]
  for (let i = 1; i <= attempts && waiting.length; i++) {
    const statuses = await Promise.all(waiting.map((url) => fetchStatus(url).catch(() => 0)))
    live.push(...waiting.filter((_, n) => statuses[n] === 200))
    waiting = waiting.filter((_, n) => statuses[n] !== 200)
    if (waiting.length && i < attempts) await sleep(delayMs)
  }
  for (const url of waiting) log(`[indexnow] not live, skipped (the sitemap will surface it): ${url}`)
  if (!live.length) return { pinged: [], notLive: waiting }

  try {
    const r = await ping(live)
    if (!r.ok) {
      log(`[indexnow] ping not accepted: ${r.status}`)
      return { pinged: [], notLive: waiting }
    }
  } catch (e) {
    log(`[indexnow] ping failed (non-fatal): ${e instanceof Error ? e.message : e}`)
    return { pinged: [], notLive: waiting }
  }
  for (const url of live) log(`[indexnow] pinged ${url}`)
  return { pinged: live, notLive: waiting }
}
