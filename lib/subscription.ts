// Subscription status for BhaavBrief Pro.
//
// The record lives in Clerk, on the user it belongs to (privateMetadata.pro; proTest for test-card purchases on staging).
// Cashfree is the proof of payment and is asked directly when a record looks
// out of date. Nothing here needs Redis to work: until 2026-12 this record was
// in Redis, whose monthly limit was used up by unrelated features, and buying,
// renewing and cancelling all stopped with it.
//
// Redis is still READ in one case: a subscriber from before the move, whose
// record is copied to Clerk the first time it is needed (legacyRecord).
//
// Internal access — for backend scripts (e.g. the reel campaign pipeline)
// that need real Pro-tier data with no Clerk session at all, see
// hasInternalAccess() below. Browser-based Pro verification (does the real
// UI/UX work) goes through the dev.bhaavbrief.in staging domain instead —
// Cashfree sandbox mode (lib/cashfree.ts) already runs the real subscribe
// flow there with test cards, so no auth-bypass code is needed for that.

import { redisCommand } from './redis'
import { clerkClient } from '@clerk/nextjs/server'
import { cashfreeCheckoutMode, getCashfreeSubscriptionPayments, paidUntil } from './cashfree'
import type { Plan } from './proPlans'

export type { Plan } from './proPlans'
export type SubStatus = 'active' | 'cancelling' | 'cancelled' | 'expired'

export interface ProRecord {
  /** "cancelling" = renewal stopped, Pro kept until expiresAt. */
  status:         SubStatus | null
  plan:           Plan | null
  expiresAt:      string | null
  /** Our own subscription ID ("bb_..."), the one Cashfree's API takes. */
  merchantSubId:  string | null
  /** Cashfree's cf_subscription_id, for display and support. */
  providerSubId:  string | null
  /** Subscriptions that are over: a late event for one never restores Pro. */
  ended:          string[]
  /** Webhook deliveries already applied. */
  seen:           string[]
  /** Last checkout started, until its payment is recorded. */
  pending:        { subId: string; plan: Plan; startedAt: string } | null
  /**
   * True when the old Redis record could not be read, so this comes from the
   * isPro copy Clerk has always held, which has no subscription ID.
   */
  incomplete?:    boolean
}

const EMPTY: ProRecord = {
  status: null, plan: null, expiresAt: null, merchantSubId: null, providerSubId: null,
  ended: [], seen: [], pending: null,
}
const KEEP_ENDED = 10
const KEEP_SEEN = 12

// Statuses that still grant Pro until expiresAt. A cancelled plan keeps the
// days the user already paid for — access ends when the period does.
const PRO_STATUSES = new Set<SubStatus | null>(['active', 'cancelling'])

export function recordIsPro(record: ProRecord, now = Date.now()): boolean {
  return PRO_STATUSES.has(record.status) && !!record.expiresAt && Date.parse(record.expiresAt) > now
}

// ── Reading and writing ──────────────────────────────────────────────────

// The staging site signs in the same users as the live one but takes test
// cards. Its purchases are kept under their own key, so a payment made with a
// test card can never give Pro on the live site, or change a real plan.
const isLive = () => cashfreeCheckoutMode() === 'production'
const recordKey = () => (isLive() ? 'pro' : 'proTest')

/** The record a pre-move subscriber has in Redis, or null if there is none. Throws if Redis does. */
async function legacyRecord(userId: string): Promise<ProRecord | null> {
  const fields = ['status', 'plan', 'expires_at', 'merchant_sub_id', 'provider_sub_id']
  const values = await redisCommand('MGET', ...fields.map(f => `sub:${userId}:${f}`)) as (string | null)[]
  const [status, plan, expiresAt, merchantSubId, providerSubId] = values
  if (!status) return null
  return {
    ...EMPTY,
    status: status as SubStatus, plan: plan as Plan | null, expiresAt, merchantSubId, providerSubId,
  }
}

export async function getProRecord(userId: string): Promise<ProRecord> {
  const clerk = await clerkClient()
  const user = await clerk.users.getUser(userId)
  const stored = user.privateMetadata?.[recordKey()] as Partial<ProRecord> | undefined
  // `status` is missing when only a checkout has been started since the move.
  if (stored?.status || !isLive()) return { ...EMPTY, ...stored }

  const mirror = user.publicMetadata as { isPro?: boolean; planExpires?: string | null; plan?: Plan | null; cancelling?: boolean }
  // Every activation has always written this copy, so no copy means the user
  // never subscribed and there is nothing in Redis to look for.
  if (mirror?.planExpires === undefined) return { ...EMPTY, ...stored }

  try {
    const legacy = await legacyRecord(userId)
    if (!legacy) return { ...EMPTY, ...stored }
    const record = { ...legacy, ...(stored?.pending ? { pending: stored.pending } : {}) }
    await saveProRecord(userId, record)
    return record
  } catch (err) {
    console.error('[subscription] old record not copied yet, using the copy in Clerk', err)
    return {
      ...EMPTY, ...stored,
      status: mirror.isPro ? (mirror.cancelling ? 'cancelling' : 'active') : 'cancelled',
      plan: mirror.plan ?? null,
      expiresAt: mirror.planExpires ?? null,
      incomplete: true,
    }
  }
}

async function saveProRecord(userId: string, record: ProRecord): Promise<void> {
  const { incomplete: _incomplete, ...rest } = record
  const pro = { ...rest, ended: record.ended.slice(-KEEP_ENDED), seen: record.seen.slice(-KEEP_SEEN) }
  const clerk = await clerkClient()
  await clerk.users.updateUserMetadata(userId, {
    // Clerk merges: null removes a key, an array is replaced whole.
    privateMetadata: { [recordKey()]: pro },
    ...(isLive() ? {
      publicMetadata: {
        isPro: PRO_STATUSES.has(pro.status),
        planExpires: pro.expiresAt,
        plan: pro.plan,
        cancelling: pro.status === 'cancelling',
      },
    } : {}),
  })
  proUntil.delete(userId)
}

// ── Asking Cashfree when the record looks out of date ────────────────────

// Per server instance, so repeated page views don't each ask Cashfree.
const askedCashfreeAt = new Map<string, number>()
const ASK_AGAIN_MS = 10 * 60 * 1000
const ASK_AGAIN_NEW_CHECKOUT_MS = 8 * 1000
const NEW_CHECKOUT_MS = 15 * 60 * 1000
const FORGET_PENDING_MS = 3 * 24 * 3600 * 1000
const STOP_ASKING_AFTER_EXPIRY_MS = 60 * 24 * 3600 * 1000

function mayAskCashfree(subId: string, everyMs: number, now: number): boolean {
  if (now - (askedCashfreeAt.get(subId) ?? 0) < everyMs) return false
  if (askedCashfreeAt.size > 5000) askedCashfreeAt.clear()
  askedCashfreeAt.set(subId, now)
  return true
}

/**
 * Repairs a record whose webhook never arrived: a new purchase that was paid,
 * or a renewal that was charged. Only a successful payment at Cashfree can
 * grant or extend Pro here. Returns the record unchanged if Cashfree can't be
 * reached; the next check asks again.
 */
export async function refreshFromCashfree(userId: string, record: ProRecord, now = Date.now()): Promise<ProRecord> {
  const { pending } = record
  if (pending && !record.ended.includes(pending.subId)) {
    const age = now - Date.parse(pending.startedAt)
    const every = age < NEW_CHECKOUT_MS ? ASK_AGAIN_NEW_CHECKOUT_MS : ASK_AGAIN_MS
    if (age < FORGET_PENDING_MS && mayAskCashfree(pending.subId, every, now)) {
      const until = await askPaidUntil(pending.subId, pending.plan)
      if (until && until.getTime() > now) {
        const next: ProRecord = {
          ...record, status: 'active', plan: pending.plan, expiresAt: until.toISOString(),
          merchantSubId: pending.subId, providerSubId: null, pending: null, incomplete: false,
        }
        await saveProRecord(userId, next)
        return next
      }
    }
  }

  const { merchantSubId, plan, expiresAt } = record
  const expired = expiresAt !== null && Date.parse(expiresAt) <= now
  if (
    record.status === 'active' && expired && merchantSubId && plan &&
    now - Date.parse(expiresAt) < STOP_ASKING_AFTER_EXPIRY_MS &&
    mayAskCashfree(merchantSubId, ASK_AGAIN_MS, now)
  ) {
    const until = await askPaidUntil(merchantSubId, plan)
    if (until && until.getTime() > now) {
      const next: ProRecord = { ...record, expiresAt: until.toISOString() }
      await saveProRecord(userId, next)
      return next
    }
  }
  return record
}

async function askPaidUntil(subId: string, plan: Plan): Promise<Date | null> {
  try {
    return paidUntil(await getCashfreeSubscriptionPayments(subId), plan)
  } catch (err) {
    askedCashfreeAt.delete(subId)
    console.error('[subscription] could not check payments at Cashfree', err)
    return null
  }
}

// ── Is this user Pro? ────────────────────────────────────────────────────

// Only a "yes" is remembered, and only for a minute, so a new subscriber is
// never told "no" by an old answer.
const proUntil = new Map<string, number>()
const REMEMBER_MS = 60 * 1000

export async function getCurrentProRecord(userId: string): Promise<ProRecord> {
  const record = await getProRecord(userId)
  if (recordIsPro(record) && !(record.status === 'cancelling' && record.pending)) return record
  return refreshFromCashfree(userId, record)
}

export async function isProUser(userId: string | null): Promise<boolean> {
  if (!userId) return false
  const now = Date.now()
  if ((proUntil.get(userId) ?? 0) > now) return true

  const record = await getCurrentProRecord(userId)
  const pro = recordIsPro(record, now)
  if (pro) {
    if (proUntil.size > 5000) proUntil.clear()
    proUntil.set(userId, Math.min(now + REMEMBER_MS, Date.parse(record.expiresAt!)))
  }
  return pro
}

// For routes that serve free data to everyone and only *extra* data to Pro:
// an outage should degrade a signed-in user to the free tier, not turn the
// whole response into a 500.
export async function isProUserOrFree(userId: string | null): Promise<boolean> {
  try {
    return await isProUser(userId)
  } catch (err) {
    console.error('[subscription] Pro check failed, serving free tier', err)
    return false
  }
}

// Bearer-secret check for server-to-server internal access (backend scripts
// hitting Pro-gated API routes with no Clerk session at all). A real
// customer's browser never sends this header — there is no UI, cookie, or
// normal request path that would ever attach it. Deliberately a separate
// secret from CRON_SECRET: that one scopes to the app's own cron/ops infra,
// this one grants Pro-data access — a different privilege, kept on a
// different secret so a leak of one doesn't grant the other.
export function hasInternalAccess(headers: Headers): boolean {
  const auth = headers.get('authorization')
  return !!process.env.INTERNAL_ACCESS_SECRET && auth === `Bearer ${process.env.INTERNAL_ACCESS_SECRET}`
}

// ── Changes ──────────────────────────────────────────────────────────────

/** Remembers a checkout, so its payment is found even if no webhook arrives. */
export async function rememberCheckout(userId: string, subId: string, plan: Plan): Promise<void> {
  const clerk = await clerkClient()
  await clerk.users.updateUserMetadata(userId, {
    privateMetadata: { [recordKey()]: { pending: { subId, plan, startedAt: new Date().toISOString() } } },
  })
}

/** Renewal stopped by the user: Pro stays on until the existing expiresAt. */
export async function markCancelling(userId: string, record: ProRecord): Promise<void> {
  await saveProRecord(userId, {
    ...record,
    status: 'cancelling',
    ended: record.merchantSubId ? [...record.ended, record.merchantSubId] : record.ended,
  })
}

export type SubscriptionEvent =
  | { kind: 'paid' | 'active'; subId: string | undefined; providerSubId: string; plan: Plan; expiresAt: Date }
  | { kind: 'stopped' | 'over'; subId: string | undefined }

/**
 * Applies one webhook event and saves it together with the delivery's ID, so
 * an event is marked as handled only if its change was saved. Returns what was
 * done, for the log. Throws if the change could not be saved, so the route can
 * answer 500 and Cashfree sends the event again.
 */
export async function applySubscriptionEvent(
  userId: string,
  deliveryId: string,
  event: SubscriptionEvent,
): Promise<string> {
  const record = await getProRecord(userId)
  if (record.seen.includes(deliveryId)) return 'duplicate'

  const { subId } = event
  // A user can have more than one Cashfree subscription over time (change-plan,
  // abandoned checkouts, re-subscribing). Rows with no ID are treated as current.
  const isCurrent = !subId || !record.merchantSubId || record.merchantSubId === subId
  const seen = [...record.seen, deliveryId]

  if (!('plan' in event)) {
    const ended = subId && !record.ended.includes(subId) ? [...record.ended, subId] : record.ended
    if (record.incomplete) throw new Error('current subscription unknown until the old record can be read')
    if (!isCurrent) {
      // e.g. the old plan's CANCELLED event arriving after a change-plan
      // purchase — must not touch the user's current, paid subscription.
      await saveProRecord(userId, { ...record, ended, seen })
      return 'ignored: not current subscription'
    }
    const status: SubStatus = event.kind === 'stopped' && record.status !== 'cancelled' ? 'cancelling' : 'cancelled'
    await saveProRecord(userId, { ...record, status, ended, seen })
    return event.kind === 'stopped' ? 'cancelling: access until period end' : 'deactivated'
  }

  if (subId && record.ended.includes(subId)) return 'ignored: subscription already ended'

  // Never moves expiry earlier: events can arrive late or carry an older date
  // than a renewal already applied. A different, older subscription's leftover
  // days are not added to a new plan unless they run longer.
  const current = PRO_STATUSES.has(record.status) && record.expiresAt ? Date.parse(record.expiresAt) : 0
  const next: ProRecord = {
    ...record,
    status: 'active',
    plan: event.plan,
    expiresAt: new Date(Math.max(event.expiresAt.getTime(), current)).toISOString(),
    merchantSubId: subId ?? record.merchantSubId,
    providerSubId: event.providerSubId || record.providerSubId,
    pending: record.pending?.subId === subId ? null : record.pending,
    seen,
  }
  await saveProRecord(userId, next)
  return record.status === 'active' && isCurrent ? 'refreshed' : 'activated'
}
