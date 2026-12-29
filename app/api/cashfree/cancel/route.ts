import { NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { cancelCashfreeSubscription } from '@/lib/cashfree'
import { getCurrentProRecord, markCancelling, recordIsPro } from '@/lib/subscription'
import { checkFixedWindowRateLimit } from '@/lib/rateLimit'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(): Promise<NextResponse> {
  const { userId } = await auth()
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!await checkFixedWindowRateLimit(`cancel:${userId}`, 5, 3600)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const record = await getCurrentProRecord(userId)
  if (!recordIsPro(record)) {
    return NextResponse.json({ error: 'No active subscription to cancel' }, { status: 400 })
  }

  if (record.status === 'cancelling') {
    return NextResponse.json(
      { error: 'Your plan is already cancelled — Pro stays active until the end of your paid period' },
      { status: 400 },
    )
  }

  const { merchantSubId } = record
  if (!merchantSubId) {
    // Subscription activated before this field was tracked, or a non-Cashfree
    // provider — nothing we can call Cashfree's API with. Caller falls back to
    // the manual "contact support" path.
    return NextResponse.json(
      { error: 'Unable to cancel automatically — please contact support' },
      { status: 409 },
    )
  }

  try {
    await cancelCashfreeSubscription(merchantSubId)
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Cancellation failed'
    console.error('[cashfree/cancel]', message)
    return NextResponse.json({ error: message }, { status: 502 })
  }

  // Renewal is stopped at Cashfree; the user keeps Pro for the days they have
  // already paid for (the Cancel button promises exactly this). isProUser
  // turns it off once expires_at passes. Cashfree's own CANCELLED webhook for
  // this subscription sets the same state again when it arrives.
  try {
    await markCancelling(userId, record)
  } catch (err) {
    // Renewal has already been stopped, which is what the user asked for.
    console.error('[cashfree/cancel] cancelled at Cashfree but not saved yet', err)
  }

  return NextResponse.json({ ok: true })
}
