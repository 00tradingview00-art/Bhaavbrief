/**
 * Pings IndexNow for a morning brief only once that brief is actually
 * published and live. See scripts/lib/indexNow.mjs for why pinging exists.
 *
 * Why this is a separate step and not inside generate-brief.js: the generator
 * used to ping right after writing the draft to disk, which is before the
 * publish gate, the compliance lint, the human gate, the commit and the Vercel
 * deploy. So (1) the URL of a draft the gate then rejected was pinged, and
 * (2) even for a draft that passed, the page did not exist yet when the search
 * engine came to fetch it (the deploy lands about 2 minutes after the commit;
 * the 17 Dec brief was pinged at 04:01:44 UTC and committed at 04:01:53).
 *
 * The URL is read from the committed brief's own `urlSlug:` frontmatter, which
 * generate-brief.js writes: the slug is derived in exactly one place. Nothing
 * here throws; a failed ping must never fail a publish.
 *
 * "Live" cannot be judged by the HTTP status. /briefs/<unknown-slug> answers
 * 200 with a "Brief not found" page marked noindex (checked 17 Dec 2026: the
 * not-found UI streams after the status line is sent), so a status check would
 * call a rejected draft's URL live. The page body must contain this brief's own
 * title instead.
 */

const escapeHtml = (t) =>
  t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')

/** @param {string} mdx @returns {string|null} the brief's frontmatter title */
export function briefTitleFromMdx(mdx) {
  const frontmatter = mdx.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? ''
  return frontmatter.match(/^title:\s*"(.+)"\s*$/m)?.[1] ?? null
}

/** True only for a real page of this brief: HTTP 200, not the not-found page, with the brief's title in it. */
export function isBriefPageLive({ status, body }, title) {
  if (status !== 200 || !title) return false
  if (/<title>\s*Brief not found/i.test(body)) return false
  return body.includes(title) || body.includes(escapeHtml(title))
}

/** @param {string} mdx @returns {string|null} absolute URL, or null if the brief has no urlSlug */
export function briefUrlFromMdx(mdx) {
  const frontmatter = mdx.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? ''
  const slug = frontmatter.match(/^urlSlug:\s*"([^"\n]+)"\s*$/m)?.[1]
  return slug ? `https://bhaavbrief.in/briefs/${slug}` : null
}

/**
 * @param {object} p
 * @param {string} p.mdx            the committed brief's text
 * @param {(url: string) => Promise<{ok: boolean, status?: number}>} p.ping   pingIndexNow
 * @param {(url: string) => Promise<{status: number, body: string}>} p.fetchPage   a GET of the page
 * @param {(ms: number) => Promise<void>} [p.sleep]
 * @param {number} [p.attempts=3]   how many times to look for the page
 * @param {number} [p.delayMs=15000]
 * @param {(m: string) => void} [p.log]
 * @returns {Promise<'pinged'|'rejected-by-indexnow'|'not-live'|'no-slug'|'error'>}
 */
export async function pingBriefIfLive({
  mdx, ping, fetchPage, sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  attempts = 3, delayMs = 15000, log = () => {},
}) {
  const url = briefUrlFromMdx(mdx)
  if (!url) {
    log('[indexnow] brief has no urlSlug; nothing to ping')
    return 'no-slug'
  }
  const title = briefTitleFromMdx(mdx)
  try {
    let live = false
    for (let i = 1; i <= attempts; i++) {
      let page = { status: 0, body: '' }
      try { page = await fetchPage(url) } catch { /* treated as not live yet */ }
      if (isBriefPageLive(page, title)) { live = true; break }
      log(`[indexnow] ${url} not live yet (status ${page.status || 'no response'}), attempt ${i}/${attempts}`)
      if (i < attempts) await sleep(delayMs)
    }
    if (!live) {
      log('[indexnow] page is not live; skipping the ping (the sitemap will surface it)')
      return 'not-live'
    }
    const r = await ping(url)
    if (!r.ok) {
      log(`[indexnow] ping not accepted: ${r.status}`)
      return 'rejected-by-indexnow'
    }
    log(`[indexnow] pinged ${url}`)
    return 'pinged'
  } catch (e) {
    log(`[indexnow] ping failed (non-fatal): ${e instanceof Error ? e.message : e}`)
    return 'error'
  }
}
