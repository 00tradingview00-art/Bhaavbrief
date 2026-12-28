// Rate limiting. Two kinds, on purpose:
//  - checkFixedWindowRateLimit: in-memory, for the high-traffic public GET
//    routes. Uses no Redis commands.
//  - checkRateLimit / rateLimitStatus: shared sliding window in Upstash Redis,
//    for the few low-traffic routes that cost money or send email.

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

// Above this many tracked keys, expired windows are swept out so a long-lived
// instance can't grow the map without bound.
const MAX_TRACKED_KEYS = 5_000
const windows = new Map<string, { count: number; resetAt: number }>()

/**
 * Per-IP throttle for high-frequency public GET routes (prices, options
 * chain, etc.), counted in this server instance's memory.
 *
 * It used to run one Redis script per request, which was the largest share of
 * the Upstash free plan's 500k commands a month and helped exhaust it on
 * 2026-12-21. The trade-off: each warm instance counts separately, so a
 * caller spread over N instances can reach N times the limit. That is fine
 * for a flood guard on free, CDN-cached data. Don't use it where every
 * request costs money (see rateLimitStatus above).
 */
export async function checkFixedWindowRateLimit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const now = Date.now()
  const current = windows.get(key)
  if (current && current.resetAt > now) {
    current.count += 1
    return current.count <= limit
  }

  if (windows.size >= MAX_TRACKED_KEYS) {
    for (const [k, w] of windows) if (w.resetAt <= now) windows.delete(k)
    // Still full of live windows (a flood from many addresses): drop the oldest.
    if (windows.size >= MAX_TRACKED_KEYS) windows.delete(windows.keys().next().value!)
  }
  windows.delete(key) // re-insert at the end, so the first key is the oldest window
  windows.set(key, { count: 1, resetAt: now + windowSeconds * 1000 })
  return 1 <= limit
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
