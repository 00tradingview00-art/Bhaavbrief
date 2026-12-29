'use client'

import { useEffect, useState } from 'react'

// Single source of truth for client-side Pro checks. Reuses the existing
// /api/cashfree/poll-status endpoint (already does auth() -> isProUser() ->
// live read of the subscription record, already rate-limited) instead of trusting Clerk's cached
// user.publicMetadata.isPro, which nothing in the app ever force-refreshes
// after a purchase — that staleness was the direct cause of a paying user
// seeing "locked" on some pages and "unlocked" on others simultaneously.
//
// Multiple components mounting on the same page (nav chip, chain, IV Skew,
// etc.) share one in-flight fetch + a short-lived cache so they don't each
// hit the endpoint independently.
//
// No Clerk import here, deliberately — mirrors components/AuthNavChip.tsx's
// fix. This hook's only Clerk client usage was useUser(), used solely to
// seed an initial value and gate the fetch behind isSignedIn — both already
// covered by fetchProStatus()'s own 200(+isPro)/401 response. But because this
// hook is pulled into OptionChain/IVSkewChart/OIBuildupChart/StrategyBuilder/
// MarketsClient/BasisClient/ProBlurGate/ProToolsBanner, that one useUser()
// call forced app/options, app/tools, app/markets, app/basis and
// app/research's layouts to each mount a full ClerkProvider — the identical
// class of PageSpeed regression (Desktop 99->84, Total Blocking Time 340ms)
// AuthNavChip.tsx's fix eliminated for the nav chip, just with a much wider
// blast radius. Trade-off: a returning Pro user now sees the locked state
// for one fetch round-trip instead of an instant unlock — the same
// trade-off AuthNavChip.tsx already made.

export interface ProStatus {
  isPro: boolean
  /** Pro until the paid period ends, but renewal stopped — may buy a new plan. */
  cancelling: boolean
}

export interface AuthStatus extends ProStatus {
  signedIn: boolean
}

const FREE: ProStatus = { isPro: false, cancelling: false }
const SIGNED_OUT: AuthStatus = { signedIn: false, ...FREE }

let cached: { status: AuthStatus; expiresAt: number } | null = null
let inFlight: Promise<AuthStatus> | null = null
const CACHE_MS = 15_000

/**
 * Whether this browser may have a Clerk session, read from Clerk's
 * `__client_uat` cookie (not HttpOnly; Clerk sets it on the site's own domain,
 * suffixed `__client_uat_<id>` on newer SDKs). It holds the last sign-in time
 * as Unix seconds, and "0" or nothing once signed out. A signed-out visitor
 * then never calls /api/cashfree/poll-status: before, every page view sent it
 * one or two requests that were bound to come back 401, which showed as a
 * console error and cost a function invocation each. A positive value only
 * means "ask the server", which stays the source of truth.
 */
export function mayHaveClerkSession(cookie: string = typeof document === 'undefined' ? '' : document.cookie): boolean {
  const re = /(?:^|;\s*)__client_uat(?:_[A-Za-z0-9-]+)?=([^;]*)/g
  for (let m = re.exec(cookie); m; m = re.exec(cookie)) {
    if (Number(m[1]) > 0) return true
  }
  return false
}

/**
 * Signed-in and Pro state from one shared, briefly cached fetch, for every
 * component on the page (nav chip included). 200 + isPro field = signed in,
 * 401 = signed out.
 */
export function fetchAuthStatus(): Promise<AuthStatus> {
  if (!mayHaveClerkSession()) return Promise.resolve(SIGNED_OUT)

  const now = Date.now()
  if (cached && cached.expiresAt > now) return Promise.resolve(cached.status)
  if (inFlight) return inFlight

  inFlight = fetch('/api/cashfree/poll-status')
    .then(r => (r.ok ? r.json() : null))
    .then((d: { isPro?: boolean; cancelling?: boolean } | null) => {
      const isPro = d?.isPro === true
      const status = { signedIn: d !== null, isPro, cancelling: isPro && d?.cancelling === true }
      cached = { status, expiresAt: Date.now() + CACHE_MS }
      return status
    })
    .catch(() => SIGNED_OUT)
    .finally(() => { inFlight = null })

  return inFlight
}

function fetchProStatus(): Promise<ProStatus> {
  return fetchAuthStatus().then(({ isPro, cancelling }) => ({ isPro, cancelling }))
}

export function useProStatus(): ProStatus {
  const [status, setStatus] = useState<ProStatus>(FREE)

  useEffect(() => {
    let cancelled = false
    fetchProStatus().then(v => { if (!cancelled) setStatus(v) })
    return () => { cancelled = true }
  }, [])

  return status
}

export function useIsPro(): boolean {
  return useProStatus().isPro
}
