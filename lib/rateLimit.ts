// Sliding-window rate limiter via Upstash Redis REST API.

export function getClientIp(req: { headers: { get(name: string): string | null } }): string {
  // Vercel's edge appends the real connecting IP as the LAST entry in
  // x-forwarded-for — earlier entries are client-supplied and spoofable.
  const xff = req.headers.get('x-forwarded-for')
  const last = xff?.split(',').pop()?.trim()
  if (last) return last
  return req.headers.get('x-real-ip') ?? 'unknown'
}

export type RateLimitStatus = 'allowed' | 'limited' | 'unknown'

/**
 * 'unknown' when Redis isn't configured or errors — the caller decides.
 * checkRateLimit() below treats it as allowed (fail open), which is right for
 * cheap routes but not for ones that spend money per request (see
 * /api/search, which skips its paid AI call when the limit can't be checked).
 */
export async function rateLimitStatus(key: string, limit: number, windowMs: number): Promise<RateLimitStatus> {
  const url   = process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.UPSTASH_REDIS_REST_TOKEN
  if (!url || !token) return 'unknown'

  const now = Date.now()

  try {
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }

    // Remove entries older than the window, add current timestamp, count window entries
    await fetch(`${url}/zremrangebyscore/${key}/0/${now - windowMs}`, { method: 'POST', headers })
    await fetch(`${url}/zadd/${key}/${now}/${now}`,                   { method: 'POST', headers })
    await fetch(`${url}/expire/${key}/${Math.ceil(windowMs / 1000)}`, { method: 'POST', headers })
    const countRes = await fetch(`${url}/zcard/${key}`,               { method: 'POST', headers })
    const result = await readCount(countRes)
    // An Upstash error reply (quota exceeded, bad token, ...) has no numeric
    // result. That's "couldn't check", not "over the limit".
    if (result === null) return 'unknown'
    return result <= limit ? 'allowed' : 'limited'
  } catch {
    return 'unknown'
  }
}

export async function checkRateLimit(key: string, limit: number, windowMs: number): Promise<boolean> {
  return (await rateLimitStatus(key, limit, windowMs)) !== 'limited'  // fail open
}

/**
 * INCR a fixed-window counter and give it a TTL if it has none, in one atomic
 * Redis call.
 *
 * The earlier SET ... EX ... NX followed by a separate INCR had a race: if
 * the key expired between the two calls, INCR recreated it with no TTL. From
 * then on SET ... NX never applied again, the count only grew, and once it
 * passed the limit that key was rate-limited forever. Running both steps in
 * one script closes the race, and the TTL check also repairs any key that is
 * already stuck without an expiry, on its next request.
 */
export const INCR_WITH_TTL_SCRIPT =
  "local c = redis.call('INCR', KEYS[1]) " +
  "if redis.call('TTL', KEYS[1]) < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end " +
  'return c'

/**
 * Cheaper per-IP throttle for high-frequency public GET routes (prices,
 * options chain, etc.): one atomic INCR-with-TTL script instead of
 * checkRateLimit's 4-call sliding-window zset, since those routes can be
 * polled every 10s by many legitimate concurrent visitors. Fixed window (not
 * sliding), same fail-open posture as checkRateLimit: a Redis hiccup must
 * never turn into a site-wide 429 on these public routes.
 */
export async function checkFixedWindowRateLimit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const url   = process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.UPSTASH_REDIS_REST_TOKEN
  if (!url || !token) return true

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(['EVAL', INCR_WITH_TTL_SCRIPT, '1', key, String(windowSeconds)]),
      cache: 'no-store',
    })
    const count = await readCount(res)
    // Fail open, as documented above. Upstash answers errors such as
    // "ERR max requests limit exceeded" with an { error } body and no numeric
    // result; that means "couldn't check", not "over the limit".
    if (count === null) return true
    return count <= limit
  } catch {
    return true
  }
}

// Numeric `result` of an Upstash REST reply, or null for an error reply
// (non-2xx status, an { error } body, or a non-numeric result).
async function readCount(res: Response): Promise<number | null> {
  if (!res.ok) {
    console.warn('Upstash rate-limit check failed:', res.status)
    return null
  }
  const body = await res.json() as { result?: unknown; error?: string }
  if (typeof body.result !== 'number') {
    console.warn('Upstash rate-limit check returned no count:', body.error ?? 'no result')
    return null
  }
  return body.result
}
