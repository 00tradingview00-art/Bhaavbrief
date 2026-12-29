import { unstable_cache } from 'next/cache'
import { redisCommand } from './redis'

/**
 * Whether a new Pro payment could be recorded right now.
 *
 * A subscription only becomes Pro once the webhook has saved it, so taking a
 * payment while the store refuses writes would charge someone and leave them
 * without Pro. Reads can still work when writes are refused (Upstash over its
 * monthly limit, Dec 2026), so this has to be a real write.
 */
export async function canRecordPayments(): Promise<boolean> {
  try {
    await redisCommand('SET', 'payments:probe', '1', 'EX', '3600')
    return true
  } catch {
    return false
  }
}

// Shared by all visitors for ten minutes: at most about 4,500 commands a
// month, however many people open the Pro page.
export const canRecordPaymentsCached = unstable_cache(canRecordPayments, ['payments-available'], { revalidate: 600 })
