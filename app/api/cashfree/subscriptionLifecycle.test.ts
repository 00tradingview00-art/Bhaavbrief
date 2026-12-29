import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHmac } from 'crypto'
import { NextRequest } from 'next/server'

// End-to-end lifecycle tests for the Cashfree webhook, checkout, cancel,
// change-plan and poll-status routes, run against the real lib/subscription.ts
// with an in-memory Clerk. Redis refuses everything unless a test says
// otherwise: that was the state of production in Dec 2026, and payments must
// work in it. The scenarios are real failure modes from the 2026-09-30 review
// and from that outage.

type Json = Record<string, unknown>
const users = new Map<string, { privateMetadata: Json; publicMetadata: Json }>()

// Clerk's documented behaviour: deep merge, null removes a key, arrays replace.
function merge(target: Json, patch: Json): Json {
  const out = { ...target }
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) delete out[k]
    else if (typeof v === 'object' && !Array.isArray(v)) out[k] = merge((out[k] as Json) ?? {}, v as Json)
    else if (v !== undefined) out[k] = v
  }
  return out
}

const { redisCommand } = vi.hoisted(() => ({ redisCommand: vi.fn() }))
vi.mock('@/lib/redis', () => ({ redisCommand }))
const redisDown = async () => { throw new Error('Redis failed: 400 ERR max requests limit exceeded') }

const getUser = vi.fn(async (id: string) => {
  const user = users.get(id)
  if (!user) throw Object.assign(new Error('not found'), { status: 404 })
  return { id, primaryEmailAddress: { emailAddress: 'test@example.com' }, ...structuredClone(user) }
})
const updateUserMetadata = vi.fn(async (id: string, patch: { privateMetadata?: Json; publicMetadata?: Json }) => {
  const user = users.get(id)!
  users.set(id, {
    privateMetadata: merge(user.privateMetadata, patch.privateMetadata ?? {}),
    publicMetadata:  merge(user.publicMetadata, patch.publicMetadata ?? {}),
  })
})
let authedUser: string | null = 'user_1'
vi.mock('@clerk/nextjs/server', () => ({
  clerkClient: vi.fn(async () => ({ users: { getUser, updateUserMetadata } })),
  auth: vi.fn(async () => ({ userId: authedUser })),
  currentUser: vi.fn(async () => getUser(authedUser!)),
}))

let mode: 'sandbox' | 'production' = 'production'
const cancelCashfreeSubscription = vi.fn().mockResolvedValue(undefined)
const createCashfreeSubscription = vi.fn()
const getCashfreeSubscriptionPayments = vi.fn()
const getCashfreeSubscriptionTags = vi.fn()
vi.mock('@/lib/cashfree', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/cashfree')>()),
  cashfreeCheckoutMode: () => mode,
  cancelCashfreeSubscription: (id: string) => cancelCashfreeSubscription(id),
  createCashfreeSubscription: (p: unknown) => createCashfreeSubscription(p),
  getCashfreeSubscriptionPayments: (id: string) => getCashfreeSubscriptionPayments(id),
  getCashfreeSubscriptionTags: (id: string) => getCashfreeSubscriptionTags(id),
}))

import { POST as webhook } from './webhook/route'
import { POST as cancel } from './cancel/route'
import { POST as changePlan } from './change-plan/route'
import { POST as checkout } from './checkout/route'
import { GET as pollStatus } from './poll-status/route'
import { getProRecord, type ProRecord } from '@/lib/subscription'

const SECRET = 'test_secret'
const USER = 'user_1'
const DAY = 24 * 3600 * 1000
let buyers = 0

function signedRequest(payload: object, ts: string = String(Date.now())): NextRequest {
  const raw = JSON.stringify(payload)
  const sig = createHmac('sha256', SECRET).update(ts + raw).digest('base64')
  return new NextRequest('https://bhaavbrief.in/api/cashfree/webhook', {
    method: 'POST',
    body: raw,
    headers: { 'x-webhook-signature': sig, 'x-webhook-timestamp': ts },
  })
}

function statusEvent(subId: string, status: string, extra: Record<string, unknown> = {}) {
  return {
    type: 'SUBSCRIPTION_STATUS_CHANGED',
    data: {
      subscription_details: {
        subscription_id: subId,
        cf_subscription_id: `cf_${subId}`,
        subscription_status: status,
        subscription_tags: { clerk_user_id: USER, plan: 'monthly' },
        ...extra,
      },
    },
  }
}

function paymentEvent(subId: string) {
  return {
    type: 'SUBSCRIPTION_PAYMENT_SUCCESS',
    data: {
      subscription_details: {
        subscription_id: subId,
        cf_subscription_id: `cf_${subId}`,
        subscription_tags: { clerk_user_id: USER, plan: 'monthly' },
        next_schedule_date: new Date(Date.now() + 30 * DAY).toISOString(),
      },
    },
  }
}

function setRecord(patch: Partial<ProRecord>) {
  const user = users.get(USER)!
  user.privateMetadata.pro = { ...(user.privateMetadata.pro as object), ...patch }
}
const record = () => users.get(USER)!.privateMetadata.pro as ProRecord

function seedActive(subId: string, expiresInMs = 20 * DAY) {
  setRecord({
    status: 'active', plan: 'monthly', merchantSubId: subId,
    expiresAt: new Date(Date.now() + expiresInMs).toISOString(), ended: [], seen: [],
  })
}

// Each check stands for a page view on a fresh server instance, so the
// one-minute memory of a "yes" never hides a change from a test.
async function isProUser(userId: string): Promise<boolean> {
  vi.resetModules()
  return (await import('@/lib/subscription')).isProUser(userId)
}

beforeEach(() => {
  users.clear()
  users.set(USER, { privateMetadata: {}, publicMetadata: {} })
  vi.clearAllMocks()
  redisCommand.mockReset().mockImplementation(redisDown)
  getCashfreeSubscriptionPayments.mockReset().mockResolvedValue([])
  getCashfreeSubscriptionTags.mockReset().mockResolvedValue({})
  createCashfreeSubscription.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
  authedUser = USER
  mode = 'production'
  process.env.CASHFREE_CLIENT_SECRET = SECRET
})

describe('webhook only acts on the subscription it belongs to', () => {
  it('a CANCELLED event for an old subscription does not revoke the current paid plan', async () => {
    // User switched plans: old sub_A was cancelled, new sub_B is active and paid.
    seedActive('bb_sub_B')
    const res = await webhook(signedRequest(statusEvent('bb_sub_A', 'CANCELLED')))
    expect(res.status).toBe(200)
    expect(await isProUser(USER)).toBe(true)
    expect(record().status).toBe('active')
  })

  it('a late PAYMENT_SUCCESS for a cancelled subscription does not turn Pro back on', async () => {
    seedActive('bb_sub_A', 1 * DAY)
    await cancel()
    // Period runs out.
    setRecord({ expiresAt: new Date(Date.now() - DAY).toISOString() })
    expect(await isProUser(USER)).toBe(false)

    await webhook(signedRequest(paymentEvent('bb_sub_A')))
    expect(await isProUser(USER)).toBe(false)
  })

  it('a brand-new subscription still activates normally', async () => {
    const res = await webhook(signedRequest(paymentEvent('bb_sub_NEW')))
    expect(res.status).toBe(200)
    expect(await isProUser(USER)).toBe(true)
    expect(record().merchantSubId).toBe('bb_sub_NEW')
  })
})

describe('events for subscriptions this site did not create', () => {
  it('are acknowledged without touching the user, even with a matching user tag', async () => {
    seedActive('bb_sub_A')
    for (const event of [paymentEvent('SUB_1_other'), statusEvent('SUB_1_other', 'EXPIRED')]) {
      const res = await webhook(signedRequest(event))
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ ok: true })
    }
    expect(getUser).not.toHaveBeenCalled()
    expect(record().status).toBe('active')
  })

  it('still need a valid signature', async () => {
    const req = signedRequest(paymentEvent('SUB_1_other'))
    req.headers.set('x-webhook-signature', 'wrong')
    expect((await webhook(req)).status).toBe(401)
  })

  it('an event with no subscription ID still takes the normal path', async () => {
    const res = await webhook(signedRequest({ type: 'SUBSCRIPTION_STATUS_CHANGED', data: {} }))
    expect(res.status).toBe(200)
    expect(console.error).toHaveBeenCalledWith('[cashfree/webhook] unresolved', expect.anything())
  })
})

describe('webhook replay protection', () => {
  it('rejects a correctly-signed event whose timestamp is days old', async () => {
    const fourDaysAgo = String(Date.now() - 4 * DAY)
    const res = await webhook(signedRequest(paymentEvent('bb_sub_X'), fourDaysAgo))
    expect(res.status).toBe(401)
    expect(await isProUser(USER)).toBe(false)
  })

  it('accepts a second-resolution timestamp as well as milliseconds', async () => {
    const seconds = String(Math.floor(Date.now() / 1000))
    const res = await webhook(signedRequest(paymentEvent('bb_sub_X'), seconds))
    expect(res.status).toBe(200)
    expect(await isProUser(USER)).toBe(true)
  })

  it('processes an identical delivery only once', async () => {
    const ts = String(Date.now())
    const event = paymentEvent('bb_sub_X') // built once so the replay is byte-identical
    const first = await webhook(signedRequest(event, ts))
    expect(await first.json()).toEqual({ ok: true })

    // User cancels and the period ends; a replay of the original payment
    // must not re-grant access.
    setRecord({ status: 'cancelled' })
    const replay = await webhook(signedRequest(event, ts))
    expect(await replay.json()).toEqual({ ok: true, duplicate: true })
    expect(record().status).toBe('cancelled')
  })

  it('a delivery that could not be saved is processed when it is sent again', async () => {
    const ts = String(Date.now())
    const event = paymentEvent('bb_sub_Y')
    updateUserMetadata.mockRejectedValueOnce(new Error('clerk down'))
    expect((await webhook(signedRequest(event, ts))).status).toBe(500)

    expect((await webhook(signedRequest(event, ts))).status).toBe(200)
    expect(await isProUser(USER)).toBe(true)
  })

  it('an event for a deleted account is acknowledged, so it is not sent forever', async () => {
    users.clear()
    expect((await webhook(signedRequest(paymentEvent('bb_sub_X')))).status).toBe(200)
  })
})

describe('cancelling keeps access until the paid period ends', () => {
  it('cancel keeps Pro until expiry and stops renewal at Cashfree', async () => {
    seedActive('bb_sub_A')
    const res = await cancel()
    expect(res.status).toBe(200)
    expect(cancelCashfreeSubscription).toHaveBeenCalledWith('bb_sub_A')
    expect(record().status).toBe('cancelling')
    expect(await isProUser(USER)).toBe(true)
  })

  it('Pro ends once the paid period has passed', async () => {
    seedActive('bb_sub_A')
    await cancel()
    setRecord({ expiresAt: new Date(Date.now() - 1000).toISOString() })
    expect(await isProUser(USER)).toBe(false)
  })

  it('a second cancel does not call Cashfree again', async () => {
    seedActive('bb_sub_A')
    await cancel()
    const again = await cancel()
    expect(again.status).toBe(400)
    expect(cancelCashfreeSubscription).toHaveBeenCalledTimes(1)
  })

  it("Cashfree's own CANCELLED event for the current subscription keeps access to period end", async () => {
    seedActive('bb_sub_A')
    await webhook(signedRequest(statusEvent('bb_sub_A', 'CUSTOMER_CANCELLED')))
    expect(record().status).toBe('cancelling')
    expect(await isProUser(USER)).toBe(true)
  })

  it('an EXPIRED event for the current subscription ends access', async () => {
    seedActive('bb_sub_A')
    await webhook(signedRequest(statusEvent('bb_sub_A', 'EXPIRED')))
    expect(await isProUser(USER)).toBe(false)
  })
})

describe('change plan', () => {
  function changeRequest(plan: string) {
    return new NextRequest('https://bhaavbrief.in/api/cashfree/change-plan', {
      method: 'POST',
      body: JSON.stringify({ plan }),
    })
  }

  it('keeps Pro while the user checks out the new plan, then the new plan takes over', async () => {
    seedActive('bb_sub_A')
    const res = await changePlan(changeRequest('yearly'))
    expect(res.status).toBe(200)
    expect(await isProUser(USER)).toBe(true) // no gap while checking out

    // New plan paid → activates; the old sub's CANCELLED event arriving
    // afterwards must not touch it.
    await webhook(signedRequest(paymentEvent('bb_sub_B')))
    await webhook(signedRequest(statusEvent('bb_sub_A', 'CANCELLED')))
    expect(record().merchantSubId).toBe('bb_sub_B')
    expect(record().status).toBe('active')
  })

  it('does not call Cashfree cancel again when the plan is already cancelling', async () => {
    seedActive('bb_sub_A')
    await cancel()
    const res = await changePlan(changeRequest('yearly'))
    expect(res.status).toBe(200)
    expect(cancelCashfreeSubscription).toHaveBeenCalledTimes(1)
  })
})

describe('a renewal payment extends access by a full period', () => {
  // Cashfree charges a renewal a few days before the period ends (pre-debit).
  // The payment's schedule date is the end of the *current* period, so using
  // it as the new expiry left a paying user's Pro ending on that date anyway.
  function renewalEvent(subId: string, chargeFor: Date, nextScheduleDate?: string | null) {
    return {
      type: 'SUBSCRIPTION_PAYMENT_SUCCESS',
      data: {
        subscription_id: subId,
        payment_schedule_date: chargeFor.toISOString(),
        payment_status: 'SUCCESS',
        subscription_details: {
          subscription_id: subId,
          cf_subscription_id: `cf_${subId}`,
          subscription_tags: { clerk_user_id: USER, plan: 'monthly' },
          ...(nextScheduleDate === undefined ? {} : { next_schedule_date: nextScheduleDate }),
        },
      },
    }
  }

  it('with no next_schedule_date, expiry moves a period past the charged date', async () => {
    seedActive('bb_sub_A', 3 * DAY)
    const periodEnd = new Date(record().expiresAt!)
    await webhook(signedRequest(renewalEvent('bb_sub_A', periodEnd)))
    const expires = new Date(record().expiresAt!)
    expect(expires.getTime()).toBeGreaterThanOrEqual(periodEnd.getTime() + 28 * DAY)
  })

  it('when next_schedule_date still points at the charged date, expiry still moves forward', async () => {
    seedActive('bb_sub_A', 3 * DAY)
    const periodEnd = new Date(record().expiresAt!)
    await webhook(signedRequest(renewalEvent('bb_sub_A', periodEnd, periodEnd.toISOString())))
    const expires = new Date(record().expiresAt!)
    expect(expires.getTime()).toBeGreaterThanOrEqual(periodEnd.getTime() + 28 * DAY)
  })

  it('a correct next_schedule_date is used as-is', async () => {
    seedActive('bb_sub_A', 3 * DAY)
    const periodEnd = new Date(record().expiresAt!)
    const next = new Date(periodEnd.getTime() + 30 * DAY).toISOString()
    await webhook(signedRequest(renewalEvent('bb_sub_A', periodEnd, next)))
    expect(new Date(record().expiresAt!).getTime()).toBeGreaterThanOrEqual(new Date(next).getTime())
  })

  it('a payment never shortens existing access', async () => {
    seedActive('bb_sub_A', 40 * DAY)
    const before = record().expiresAt!
    await webhook(signedRequest(renewalEvent('bb_sub_A', new Date(), new Date(Date.now() + DAY).toISOString())))
    expect(new Date(record().expiresAt!).getTime()).toBeGreaterThanOrEqual(new Date(before).getTime())
  })

  it('a later ACTIVE status event with an older schedule date does not cut the renewed period short', async () => {
    seedActive('bb_sub_A', 34 * DAY) // already renewed into next month
    const before = record().expiresAt!
    await webhook(signedRequest(statusEvent('bb_sub_A', 'ACTIVE', {
      next_schedule_date: new Date(Date.now() + 3 * DAY).toISOString(),
    })))
    expect(new Date(record().expiresAt!).getTime()).toBeGreaterThanOrEqual(new Date(before).getTime())
  })
})

describe('buying Pro with Redis refusing every command', () => {
  const buy = (plan = 'monthly') => checkout(new NextRequest('https://bhaavbrief.in/api/cashfree/checkout', {
    method: 'POST',
    body: JSON.stringify({ plan, phone: '9999999999' }),
  }))
  const paid = (extra: Json = {}) => ({
    payment_status: 'SUCCESS', payment_type: 'AUTH', payment_amount: 333, payment_schedule_date: '',
    payment_initiated_date: new Date().toISOString(), ...extra,
  })
  beforeEach(() => {
    createCashfreeSubscription.mockImplementation(async (p: { subscriptionId: string }) => ({
      subscription_id: p.subscriptionId, subscription_session_id: 'session_1',
    }))
    // Each test is a different visitor to the in-memory rate limiter.
    authedUser = USER
    vi.useFakeTimers({ now: Date.now() + (buyers += 1) * 3600_000, toFake: ['Date'] })
  })
  afterEach(() => { vi.useRealTimers() })

  it('checkout, webhook, Pro', async () => {
    const res = await buy()
    expect(res.status).toBe(200)
    expect(await isProUser(USER)).toBe(false)
    const subId = record().pending!.subId
    await webhook(signedRequest(paymentEvent(subId)))
    expect(await isProUser(USER)).toBe(true)
    expect(record().merchantSubId).toBe(subId)
    expect(record().pending).toBeUndefined()
    expect(redisCommand).not.toHaveBeenCalled()
  })

  it('a purchase whose webhook never arrives is found at Cashfree', async () => {
    await buy()
    getCashfreeSubscriptionPayments.mockResolvedValue([paid()])
    expect(await (await pollStatus()).json()).toMatchObject({ isPro: true, plan: 'monthly' })
  })

  it.each([
    ['nothing was paid', () => []],
    ['the payment failed', () => [paid({ payment_status: 'FAILED' })]],
    ['only a small card check went through', () => [paid({ payment_amount: 1 })]],
  ])('an unpaid checkout never gives Pro: %s', async (_name, payments) => {
    await buy()
    getCashfreeSubscriptionPayments.mockResolvedValue(payments())
    expect(await (await pollStatus()).json()).toMatchObject({ isPro: false })
    expect(await isProUser(USER)).toBe(false)
  })

  it('no payment page is shown if the checkout cannot be saved', async () => {
    updateUserMetadata.mockRejectedValueOnce(new Error('clerk down'))
    const res = await buy()
    expect(res.status).toBe(502)
    expect(await res.json()).not.toHaveProperty('subscriptionSessionId')
  })
})

describe('a renewal whose webhook was missed', () => {
  const charge = (forDate: number, status = 'SUCCESS') => ({
    payment_status: status, payment_type: 'CHARGE', payment_amount: 333,
    payment_initiated_date: new Date(forDate - 2 * DAY).toISOString(),
    payment_schedule_date: new Date(forDate).toISOString(),
  })

  it('is found at Cashfree before Pro is taken away', async () => {
    const periodEnd = Date.now() - 2 * DAY
    seedActive('bb_sub_A', -2 * DAY)
    getCashfreeSubscriptionPayments.mockResolvedValue([charge(periodEnd - 31 * DAY), charge(periodEnd)])
    expect(await isProUser(USER)).toBe(true)
    expect(Date.parse(record().expiresAt!)).toBeCloseTo(periodEnd + 31 * DAY, -4)
  })

  it('Pro ends when the renewal was not paid', async () => {
    seedActive('bb_sub_A', -2 * DAY)
    getCashfreeSubscriptionPayments.mockResolvedValue([charge(Date.now() - 33 * DAY), charge(Date.now() - 2 * DAY, 'FAILED')])
    expect(await isProUser(USER)).toBe(false)
  })

  it('Cashfree being unreachable does not break the page', async () => {
    seedActive('bb_sub_A', -2 * DAY)
    getCashfreeSubscriptionPayments.mockRejectedValue(new Error('timeout'))
    expect(await isProUser(USER)).toBe(false)
    getCashfreeSubscriptionPayments.mockResolvedValue([charge(Date.now() - 2 * DAY)])
    expect(await isProUser(USER)).toBe(true)
  })

  it('a cancelled plan is not brought back', async () => {
    seedActive('bb_sub_A', -2 * DAY)
    setRecord({ status: 'cancelling' })
    expect(await isProUser(USER)).toBe(false)
    expect(getCashfreeSubscriptionPayments).not.toHaveBeenCalled()
  })
})

describe('an event without our tags', () => {
  it('is matched by reading the subscription at Cashfree', async () => {
    getCashfreeSubscriptionTags.mockResolvedValue({ clerk_user_id: USER, plan: 'yearly' })
    const event = paymentEvent('bb_sub_A')
    event.data.subscription_details.subscription_tags = null as never
    expect((await webhook(signedRequest(event))).status).toBe(200)
    expect(record().plan).toBe('yearly')
  })
})

describe('subscribers from before the move, whose record is in Redis', () => {
  const expiresAt = new Date(Date.now() + 10 * DAY).toISOString()
  const mirror = { isPro: true, planExpires: expiresAt, plan: 'yearly', cancelling: false }
  const redisHolds = (...values: (string | null)[]) =>
    redisCommand.mockImplementation(async (cmd: string) => { expect(cmd).toBe('MGET'); return values })

  it('are copied to Clerk once, with everything needed to cancel', async () => {
    users.get(USER)!.publicMetadata = { ...mirror }
    redisHolds('active', 'yearly', expiresAt, 'bb_old', 'cf_old')
    expect(await isProUser(USER)).toBe(true)
    expect(record()).toMatchObject({ status: 'active', plan: 'yearly', expiresAt, merchantSubId: 'bb_old', providerSubId: 'cf_old' })
    await isProUser(USER)
    expect(redisCommand).toHaveBeenCalledTimes(1)
  })

  it('keep Pro while Redis is down, and are copied later', async () => {
    users.get(USER)!.publicMetadata = { ...mirror }
    expect(await isProUser(USER)).toBe(true)
    expect(users.get(USER)!.privateMetadata.pro).toBeUndefined()
    redisHolds('active', 'yearly', expiresAt, 'bb_old', 'cf_old')
    await isProUser(USER)
    expect(record().merchantSubId).toBe('bb_old')
  })

  it("an old plan's cancel event waits until the current plan is known", async () => {
    users.get(USER)!.publicMetadata = { ...mirror }
    expect((await webhook(signedRequest(statusEvent('bb_older', 'CANCELLED')))).status).toBe(500)
    redisHolds('active', 'yearly', expiresAt, 'bb_old', 'cf_old')
    expect((await webhook(signedRequest(statusEvent('bb_older', 'CANCELLED')))).status).toBe(200)
    expect(record().status).toBe('active')
  })

  it('users who never subscribed cost no Redis command', async () => {
    expect((await getProRecord(USER)).status).toBeNull()
    expect(await isProUser(USER)).toBe(false)
    expect(redisCommand).not.toHaveBeenCalled()
  })
})

describe('test-card purchases on the staging site, which has the same users', () => {
  it('give Pro on staging only', async () => {
    mode = 'sandbox'
    await webhook(signedRequest(paymentEvent('bb_test')))
    expect(await isProUser(USER)).toBe(true)

    mode = 'production'
    expect(await isProUser(USER)).toBe(false)
    expect(users.get(USER)!.publicMetadata).toEqual({})
  })

  it('never change a real plan', async () => {
    seedActive('bb_real')
    const before = structuredClone(record())
    mode = 'sandbox'
    await webhook(signedRequest(paymentEvent('bb_test')))
    // A new hour: earlier tests used up this user's five cancels an hour.
    vi.useFakeTimers({ now: Date.now() + 2 * 3600_000, toFake: ['Date'] })
    const res = await cancel()
    vi.useRealTimers()
    expect(res.status).toBe(200)
    expect(record()).toEqual(before)
    expect(cancelCashfreeSubscription).toHaveBeenCalledWith('bb_test')
  })
})
