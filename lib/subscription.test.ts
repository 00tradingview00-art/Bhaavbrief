import { describe, it, expect, vi, beforeEach } from 'vitest'

// The subscription lifecycle itself is covered end to end in
// app/api/cashfree/subscriptionLifecycle.test.ts.

vi.mock('./redis', () => ({ redisCommand: vi.fn() }))
const { getUser } = vi.hoisted(() => ({ getUser: vi.fn() }))
vi.mock('@clerk/nextjs/server', () => ({
  clerkClient: vi.fn(async () => ({ users: { getUser } })),
}))

vi.mock('./cashfree', async (importActual) => ({
  ...(await importActual<typeof import('./cashfree')>()),
  cashfreeCheckoutMode: () => 'production',
}))

import { isProUser, isProUserOrFree, hasInternalAccess } from './subscription'

const DAY = 86400_000
const userWith = (status: string, expiresInMs: number) => ({
  privateMetadata: { pro: { status, plan: 'monthly', expiresAt: new Date(Date.now() + expiresInMs).toISOString() } },
  publicMetadata: {},
})

beforeEach(() => {
  vi.clearAllMocks()
  delete process.env.INTERNAL_ACCESS_SECRET
})

describe('isProUser', () => {
  it('returns false for null userId', async () => {
    expect(await isProUser(null)).toBe(false)
    expect(getUser).not.toHaveBeenCalled()
  })

  it.each([
    ['active',     DAY,  true],
    ['cancelling', DAY,  true],
    ['cancelling', -1000, false],
    ['cancelled',  DAY,  false],
    ['active',     -DAY, false],
  ])('%s, %i ms left: %s', async (status, left, expected) => {
    getUser.mockResolvedValue(userWith(status, left))
    expect(await isProUser(`user_${status}_${left}`)).toBe(expected)
  })

  it('remembers a yes for a short time, but never a no', async () => {
    getUser.mockResolvedValue(userWith('active', DAY))
    await isProUser('user_yes'); await isProUser('user_yes')
    expect(getUser).toHaveBeenCalledTimes(1)
    getUser.mockClear().mockResolvedValue({ privateMetadata: {}, publicMetadata: {} })
    await isProUser('user_no'); await isProUser('user_no')
    expect(getUser).toHaveBeenCalledTimes(2)
  })
})

describe('hasInternalAccess', () => {
  it('returns false when INTERNAL_ACCESS_SECRET is unset, even with a matching-looking header', () => {
    const headers = new Headers({ authorization: 'Bearer whatever' })
    expect(hasInternalAccess(headers)).toBe(false)
  })

  it('returns false when the header is missing', () => {
    process.env.INTERNAL_ACCESS_SECRET = 'top-secret'
    expect(hasInternalAccess(new Headers())).toBe(false)
  })

  it('returns false when the header value does not match the secret', () => {
    process.env.INTERNAL_ACCESS_SECRET = 'top-secret'
    const headers = new Headers({ authorization: 'Bearer wrong-value' })
    expect(hasInternalAccess(headers)).toBe(false)
  })

  it('returns true only for an exact "Bearer <secret>" match', () => {
    process.env.INTERNAL_ACCESS_SECRET = 'top-secret'
    const headers = new Headers({ authorization: 'Bearer top-secret' })
    expect(hasInternalAccess(headers)).toBe(true)
  })

  it('is case-sensitive / exact on the bearer value (no partial match)', () => {
    process.env.INTERNAL_ACCESS_SECRET = 'top-secret'
    const headers = new Headers({ authorization: 'Bearer top-secret-extra' })
    expect(hasInternalAccess(headers)).toBe(false)
  })
})

describe('isProUserOrFree', () => {
  it('falls back to the free tier when Clerk is unreachable', async () => {
    getUser.mockRejectedValueOnce(new Error('503'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await isProUserOrFree('user_down')).toBe(false)
    spy.mockRestore()
  })

  it('returns the real answer otherwise', async () => {
    getUser.mockResolvedValueOnce(userWith('active', DAY))
    expect(await isProUserOrFree('user_ok')).toBe(true)
  })
})
