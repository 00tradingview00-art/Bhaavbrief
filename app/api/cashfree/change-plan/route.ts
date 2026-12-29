import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { cancelCashfreeSubscription } from '@/lib/cashfree'
import { getCurrentProRecord, markCancelling, recordIsPro, type Plan } from '@/lib/subscription'
import { checkFixedWindowRateLimit } from '@/lib/rateLimit'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const VALID_PLANS: Plan[] = ['daily', 'monthly', 'yearly']

export async function POST(req: NextRequest): Promise<NextResponse> {
  const { userId } = await auth()
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!await checkFixedWindowRateLimit(`change-plan:${userId}`, 5, 3600)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  let plan: string
  try {
    const body = await req.json()
    plan = typeof body.plan === 'string' ? body.plan : ''
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }
  if (!VALID_PLANS.includes(plan as Plan)) {
    return NextResponse.json({ error: 'Invalid plan' }, { status: 400 })
  }

  const record = await getCurrentProRecord(userId)
  if (!recordIsPro(record)) {
    return NextResponse.json({ error: 'No active subscription to change' }, { status: 400 })
  }

  if (record.plan === plan) {
    return NextResponse.json({ error: 'Already on this plan' }, { status: 400 })
  }

  // Already cancelled: renewal is stopped, nothing to cancel at Cashfree —
  // the caller just goes on to checkout for the new plan.
  if (record.status === 'cancelling') {
    return NextResponse.json({ ok: true })
  }

  const { merchantSubId } = record
  if (!merchantSubId) {
    return NextResponse.json(
      { error: 'Unable to change plan automatically — please contact support' },
      { status: 409 },
    )
  }

  try {
    await cancelCashfreeSubscription(merchantSubId)
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Plan change failed'
    console.error('[cashfree/change-plan]', message)
    return NextResponse.json({ error: message }, { status: 502 })
  }

  // Stop the old plan renewing but keep its paid days, so a user who abandons
  // the new checkout still has Pro until the old period ends (previously they
  // were left with nothing). When the new plan's payment lands, its webhook
  // activates it as the current subscription, and the old plan's late
  // CANCELLED event is ignored as not-current.
  await markCancelling(userId, record)

  return NextResponse.json({ ok: true })
}
