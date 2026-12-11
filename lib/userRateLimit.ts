// Fixed-window per-key counter for the Cashfree and alerts routes.
//
// INCR and the TTL are set in one atomic script (see INCR_WITH_TTL_SCRIPT in
// lib/rateLimit.ts). The earlier SET ... EX ... NX then INCR could recreate
// the key without a TTL if it expired between the two calls, which locked
// that user out of checkout, cancel or change-plan for good. The script also
// gives an already-stuck key a TTL on its next request.

import { redisCommand } from './redis'
import { INCR_WITH_TTL_SCRIPT } from './rateLimit'

export async function incrementWindow(key: string, windowSeconds: number): Promise<number> {
  return Number(await redisCommand('EVAL', INCR_WITH_TTL_SCRIPT, '1', key, String(windowSeconds)))
}
