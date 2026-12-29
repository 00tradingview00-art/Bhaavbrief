import { NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { getCurrentProRecord, recordIsPro } from '@/lib/subscription'
import { checkFixedWindowRateLimit } from '@/lib/rateLimit'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(): Promise<NextResponse> {
  const { userId } = await auth()
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!await checkFixedWindowRateLimit(`poll:${userId}`, 30, 60)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const record = await getCurrentProRecord(userId)
  const isPro = recordIsPro(record)
  return NextResponse.json({
    isPro,
    // Pro but renewal stopped — still unlocks content, but the user may buy a
    // new plan, and a purchase poller must not mistake it for a fresh activation.
    cancelling:    isPro && record.status === 'cancelling',
    planExpires:   isPro ? record.expiresAt : null,
    plan:          isPro ? record.plan : null,
    merchantSubId: isPro ? record.merchantSubId : null,
  })
}
