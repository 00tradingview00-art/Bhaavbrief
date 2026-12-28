// Shares one async result between callers in this server instance's memory, so
// many visitors asking for the same data cost one upstream call.

export interface ShareOptions {
  /** Reuse a result for this long. */
  freshMs: number
  /** If a refresh fails, keep serving the last good result until it is this old. */
  staleOnErrorMs: number
  /** After a failure, wait this long before calling upstream again. */
  retryAfterMs: number
  /** Most keys kept at once. Keys can come from request parameters. */
  maxEntries?: number
}

interface Entry<R> {
  good?: { at: number; value: R }
  failure?: { at: number; error: unknown }
}

/**
 * Wraps `fn` so that calls with the same arguments share one result:
 * concurrent calls join the one in progress, and later calls reuse its result
 * for `freshMs`. Callers get the same object, so they must not modify it.
 */
export function shareResult<A extends (string | null | undefined)[], R>(
  fn: (...args: A) => Promise<R>,
  { freshMs, staleOnErrorMs, retryAfterMs, maxEntries = 100 }: ShareOptions,
): (...args: A) => Promise<R> {
  const entries = new Map<string, Entry<R>>()
  const inFlight = new Map<string, Promise<R>>()

  function save(key: string, entry: Entry<R>) {
    entries.delete(key) // re-insert at the end, so the first key is the oldest
    if (entries.size >= maxEntries) entries.delete(entries.keys().next().value!)
    entries.set(key, entry)
  }

  function lastGoodOrThrow(entry: Entry<R>): R {
    if (entry.good && Date.now() - entry.good.at < staleOnErrorMs) return entry.good.value
    throw entry.failure!.error
  }

  async function refresh(key: string, args: A): Promise<R> {
    try {
      const value = await fn(...args)
      save(key, { good: { at: Date.now(), value } })
      return value
    } catch (error) {
      const entry = { good: entries.get(key)?.good, failure: { at: Date.now(), error } }
      save(key, entry)
      return lastGoodOrThrow(entry)
    } finally {
      inFlight.delete(key)
    }
  }

  return async (...args: A): Promise<R> => {
    // f('GOLD') and f('GOLD', null) are the same request
    const parts = args.map(a => a ?? null)
    while (parts.length && parts[parts.length - 1] === null) parts.pop()
    const key = JSON.stringify(parts)

    const entry = entries.get(key)
    if (entry?.good && Date.now() - entry.good.at < freshMs) return entry.good.value
    if (entry?.failure && Date.now() - entry.failure.at < retryAfterMs) return lastGoodOrThrow(entry)

    let pending = inFlight.get(key)
    if (!pending) {
      pending = refresh(key, args)
      inFlight.set(key, pending)
    }
    return pending
  }
}
