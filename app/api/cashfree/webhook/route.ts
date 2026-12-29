import { NextRequest, NextResponse } from 'next/server'
import { applySubscriptionEvent, type Plan, type SubscriptionEvent } from '@/lib/subscription'
import { createHash } from 'crypto'
import {
  SUBSCRIPTION_ID_PREFIX,
  WEBHOOK_MAX_AGE_MS,
  expiryFromPlan,
  getCashfreeSubscriptionTags,
  isWebhookTimestampFresh,
  parseCashfreeDate,
  planFromCashfreePlanId,
  verifyCashfreeWebhookSignature,
} from '@/lib/cashfree'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

interface CashfreeWebhookBody {
  type?: string
  data?: {
    subscription_id?: string
    cf_subscription_id?: string
    subscription_details?: {
      subscription_id?: string
      cf_subscription_id?: string
      subscription_status?: string
      subscription_expiry_time?: string
      next_schedule_date?: string | null
      subscription_tags?: Record<string, string> | null
    }
    plan_details?: {
      plan_id?: string
    }
    payment_schedule_date?: string
    payment_status?: string
  }
}

const DEACTIVATE_STATUSES = new Set([
  'CANCELLED',
  'CUSTOMER_CANCELLED',
  'EXPIRED',
  'COMPLETED',
  'CARD_EXPIRED',
])

// Of those, the ones where renewal has stopped but the current paid period
// is still valid — the user keeps Pro until expires_at. EXPIRED/COMPLETED
// mean the subscription itself has run out, so access ends now.
const KEEP_UNTIL_PERIOD_END = new Set(['CANCELLED', 'CUSTOMER_CANCELLED', 'CARD_EXPIRED'])

// One line per event in the function log, whatever the outcome.
function logEvent(merchantSubId: string | undefined, entry: { type: string; status?: string; action: string }): void {
  console.info('[cashfree/webhook]', JSON.stringify({ subscription: merchantSubId ?? 'unknown', ...entry }))
}

async function resolveUserAndPlan(
  merchantSubId: string | undefined,
  tags: Record<string, string> | null | undefined,
  planId: string | undefined,
): Promise<{ userId: string; plan: Plan } | null> {
  // An event without our tags: read them back from the subscription itself.
  const known = tags?.clerk_user_id || !merchantSubId ? tags : await getCashfreeSubscriptionTags(merchantSubId)
  const userId = known?.clerk_user_id
  if (!userId) return null
  const tag = known.plan
  const plan: Plan = tag === 'daily' || tag === 'yearly' || tag === 'monthly' ? tag : planFromCashfreePlanId(planId)
  return { userId, plan }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const rawBody = Buffer.from(await req.arrayBuffer())
  const signature = req.headers.get('x-webhook-signature')
  const timestamp = req.headers.get('x-webhook-timestamp')

  if (!verifyCashfreeWebhookSignature(rawBody, signature, timestamp)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
  }

  let body: CashfreeWebhookBody
  try {
    body = JSON.parse(rawBody.toString('utf8'))
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  // Events for subscriptions this site didn't create are acknowledged and
  // dropped here. An event with no ID at all still takes the full path below,
  // so nothing unexpected is lost silently.
  const eventSubId = body.data?.subscription_details?.subscription_id ?? body.data?.subscription_id
  if (eventSubId && !eventSubId.startsWith(SUBSCRIPTION_ID_PREFIX)) {
    return NextResponse.json({ ok: true })
  }

  if (!isWebhookTimestampFresh(timestamp)) {
    // Logged, not just refused: if Cashfree ever sent a timestamp format this
    // check doesn't understand, every activation would be dropped — this
    // makes that visible in the log immediately.
    const subId = body.data?.subscription_details?.subscription_id ?? body.data?.subscription_id
    logEvent(subId, { type: body.type ?? '', action: `rejected: stale or unreadable timestamp (${timestamp})` })
    return NextResponse.json({ error: 'Stale webhook' }, { status: 401 })
  }

  // Identifies this delivery. Saved with the change it caused, so a repeat is
  // ignored, but a delivery that failed is processed when Cashfree resends it.
  const deliveryId = createHash('sha256').update(`${timestamp}.${rawBody.toString('utf8')}`).digest('hex').slice(0, 20)
  const sentAt = new Date(Number(timestamp) < 1e12 ? Number(timestamp) * 1000 : Number(timestamp))

  const type = body.type ?? ''
  const details = body.data?.subscription_details
  const merchantSubId =
    details?.subscription_id ?? body.data?.subscription_id
  const providerSubId =
    details?.cf_subscription_id ??
    body.data?.cf_subscription_id ??
    merchantSubId ??
    ''

  let resolved: Awaited<ReturnType<typeof resolveUserAndPlan>>
  try {
    resolved = await resolveUserAndPlan(
      merchantSubId,
      details?.subscription_tags ?? undefined,
      body.data?.plan_details?.plan_id,
    )
  } catch (err) {
    console.error('[cashfree/webhook] resolve failed', err)
    return NextResponse.json({ error: 'Processing failed' }, { status: 500 })
  }

  if (!resolved) {
    // Not a BhaavBrief checkout — ack and ignore, but
    // log it: a real subscription hitting this path would otherwise fail to
    // activate with zero signal anywhere that it happened.
    console.error('[cashfree/webhook] unresolved', { type, merchantSubId, providerSubId })
    return NextResponse.json({ ok: true })
  }

  const { userId, plan } = resolved
  const status = details?.subscription_status ?? undefined
  const event = toSubscriptionEvent(type, body, plan, merchantSubId, providerSubId, sentAt)
  if (!event) {
    // A status or type with nothing to do, e.g. a charge still in progress
    // (INITIALIZED, ON_HOLD, ...) or SUBSCRIPTION_PAYMENT_FAILED.
    logEvent(merchantSubId, { type, status: status ?? body.data?.payment_status, action: 'ignored: nothing to change' })
    return NextResponse.json({ ok: true })
  }

  try {
    const action = await applySubscriptionEvent(userId, deliveryId, event)
    logEvent(merchantSubId, { type, status, action })
    return NextResponse.json(action === 'duplicate' ? { ok: true, duplicate: true } : { ok: true })
  } catch (err) {
    if ((err as { status?: number }).status === 404) {
      // The account was deleted, so resending can never succeed.
      logEvent(merchantSubId, { type, status, action: 'ignored: no such user' })
      return NextResponse.json({ ok: true })
    }
    console.error('[cashfree/webhook]', err)
    logEvent(merchantSubId, { type, status, action: `error: ${(err as Error).message}` })
    return NextResponse.json({ error: 'Processing failed' }, { status: 500 })
  }
}

function toSubscriptionEvent(
  type: string,
  body: CashfreeWebhookBody,
  plan: Plan,
  subId: string | undefined,
  providerSubId: string,
  sentAt: Date,
): SubscriptionEvent | null {
  const details = body.data?.subscription_details
  const nextSchedule = parseCashfreeDate(details?.next_schedule_date)

  if (type === 'SUBSCRIPTION_STATUS_CHANGED') {
    const status = details?.subscription_status ?? ''
    if (DEACTIVATE_STATUSES.has(status)) {
      return { kind: KEEP_UNTIL_PERIOD_END.has(status) ? 'stopped' : 'over', subId }
    }
    if (status !== 'ACTIVE') return null
    const onePeriod = expiryFromPlan(plan, sentAt)
    const reported = nextSchedule ?? parseCashfreeDate(details?.subscription_expiry_time) ?? onePeriod
    // Cap absurd far-future Cashfree plan expiry to one billing period when
    // next_schedule_date is missing (PERIODIC plans often set expiry decades out).
    const expiresAt = !nextSchedule && reported.getTime() > sentAt.getTime() + planPeriodCap(plan) ? onePeriod : reported
    return { kind: 'active', subId, providerSubId, plan, expiresAt }
  }

  if (type === 'SUBSCRIPTION_PAYMENT_SUCCESS') {
    // A renewal is charged a few days before the period ends, and
    // payment_schedule_date is that period's end — not the new one.
    // next_schedule_date can still point at the charged date too. So a paid
    // charge always buys one full period from the date it was charged for.
    // With no such date the period runs from when Cashfree sent the event, not
    // from now, so a repeat can't buy extra days.
    const chargedFor = parseCashfreeDate(body.data?.payment_schedule_date) ?? sentAt
    const expiresAt = new Date(Math.max(expiryFromPlan(plan, chargedFor).getTime(), nextSchedule?.getTime() ?? 0))
    return { kind: 'paid', subId, providerSubId, plan, expiresAt }
  }
  return null
}

function planPeriodCap(plan: Plan): number {
  if (plan === 'yearly') return 400 * 24 * 3600 * 1000
  if (plan === 'daily') return 3 * 24 * 3600 * 1000
  return 45 * 24 * 3600 * 1000
}
