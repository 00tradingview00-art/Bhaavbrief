import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { redisCommand, createCashfreeSubscription } = vi.hoisted(() => ({
  redisCommand: vi.fn(),
  createCashfreeSubscription: vi.fn(),
}))
vi.mock('@/lib/redis', () => ({ redisCommand }))
vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }))
vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'user_test' }),
  currentUser: async () => ({ primaryEmailAddress: { emailAddress: 'test@example.com' } }),
}))
vi.mock('@/lib/cashfree', async importActual => ({
  ...(await importActual<typeof import('@/lib/cashfree')>()),
  createCashfreeSubscription,
}))

import { POST } from './route'
import { canRecordPayments } from '@/lib/paymentsAvailable'

const request = () => new NextRequest('https://example.com/api/cashfree/checkout', {
  method: 'POST',
  body: JSON.stringify({ plan: 'monthly', phone: '9999999999' }),
})
const overLimit = new Error('Redis EVAL failed: 400 ERR max requests limit exceeded')

beforeEach(() => { vi.clearAllMocks(); vi.spyOn(console, 'error').mockImplementation(() => {}) })

describe('checkout while payments cannot be recorded', () => {
  it('says payments are paused and creates nothing at Cashfree', async () => {
    redisCommand.mockRejectedValue(overLimit)
    const res = await POST(request())
    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ paused: true })
    expect(createCashfreeSubscription).not.toHaveBeenCalled()
  })

  it('starts a checkout as before when the store works', async () => {
    redisCommand.mockResolvedValue(1)
    createCashfreeSubscription.mockResolvedValue({ subscription_id: 'sub_1', subscription_session_id: 'session_1' })
    const res = await POST(request())
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ subscriptionSessionId: 'session_1' })
  })
})

describe('canRecordPayments', () => {
  it('follows whether a write succeeds', async () => {
    redisCommand.mockResolvedValueOnce('OK')
    expect(await canRecordPayments()).toBe(true)
    redisCommand.mockRejectedValueOnce(overLimit)
    expect(await canRecordPayments()).toBe(false)
  })
})
