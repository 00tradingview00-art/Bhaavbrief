import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { POST } from './route'

const comeBackTo = async (host: string) =>
  (await POST(new NextRequest(`https://${host}/pro/return`, { method: 'POST' }))).headers.get('location')

describe('returning from the Cashfree payment page', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('a test-card buyer goes back to the site they bought on', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://bhaavbrief.in')
    vi.stubEnv('CASHFREE_ENV', 'sandbox')
    expect(await comeBackTo('dev.bhaavbrief.in')).toBe('https://dev.bhaavbrief.in/pro?paid=1')
  })

  it('a real buyer always goes to the live site', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://bhaavbrief.in')
    vi.stubEnv('CASHFREE_ENV', 'production')
    expect(await comeBackTo('some-other-host.example')).toBe('https://bhaavbrief.in/pro?paid=1')
  })
})
