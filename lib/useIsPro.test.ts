import { describe, it, expect } from 'vitest'
import { mayHaveClerkSession } from './useIsPro'

describe('mayHaveClerkSession', () => {
  it('is false with no Clerk cookie (first-time visitor)', () => {
    expect(mayHaveClerkSession('')).toBe(false)
    expect(mayHaveClerkSession('_ga=GA1.1.1; theme=dark')).toBe(false)
  })

  it('is false once signed out (Clerk writes 0)', () => {
    expect(mayHaveClerkSession('__client_uat=0')).toBe(false)
    expect(mayHaveClerkSession('a=1; __client_uat_AbC12-xY=0; b=2')).toBe(false)
  })

  it('is true with a sign-in time, plain or suffixed', () => {
    expect(mayHaveClerkSession('__client_uat=1765440000')).toBe(true)
    expect(mayHaveClerkSession('a=1; __client_uat_AbC12-xY=1765440000')).toBe(true)
    expect(mayHaveClerkSession('__client_uat=0; __client_uat_AbC12=1765440000')).toBe(true)
  })

  it('ignores look-alike cookie names', () => {
    expect(mayHaveClerkSession('x__client_uat=1765440000')).toBe(false)
  })
})
