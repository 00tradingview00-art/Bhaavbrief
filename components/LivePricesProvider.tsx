'use client'

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { PriceData } from '@/lib/prices'
import { isWithinMcxHours } from '@/scripts/lib/mcxHours.js'

const LivePricesContext = createContext<PriceData | null>(null)

// Single shared poll of /api/prices for the whole page tree, mounted once in
// the root layout. Before this, TickerStrip, MarketsClient, DailyBriefHome,
// CommodityTerminalGrid, CommodityPriceHero and DriverMaps each ran their own
// independent 30s/5min poll — on a page rendering more than one of them
// (e.g. the homepage: TickerStrip + CommodityTerminalGrid; a commodity page:
// TickerStrip + CommodityPriceHero + DriverMaps), that meant 2-3 near-
// simultaneous requests to /api/prices per page view. That was tripping the
// route's per-IP rate limit (confirmed: real 429s in production on
// 2026-11-20), and a 429'd poll silently keeps whatever was last shown — the
// cause of "stale on some refreshes, fresh on others." One poll here, read
// via useLivePrices(), fixes the multiplicity regardless of how many
// components on a page want the data.
//
// Cadence: every 10s during MCX hours (5 min outside them), and only while
// the tab is visible. A hidden tab stops polling and catches up with one
// fetch when it is shown again, so background tabs, which used to poll all
// session, cost nothing. Together with the route's 10s edge cache this keeps
// quotes at most ~20s old.
export const MCX_POLL_MS    = 10_000
export const CLOSED_POLL_MS = 300_000

export function LivePricesProvider({ initialPrices, children }: { initialPrices: PriceData | null; children: ReactNode }) {
  const [prices, setPrices] = useState<PriceData | null>(initialPrices)
  const pollRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    let lastFetchAt = 0
    let stopped = false

    async function load() {
      lastFetchAt = Date.now()
      try {
        const res = await fetch('/api/prices', { cache: 'no-store' })
        if (!res.ok) return
        setPrices(await res.json() as PriceData)
      } catch {
        // Keep current values — don't replace live data with nothing
      }
    }

    const interval = () => (isWithinMcxHours() ? MCX_POLL_MS : CLOSED_POLL_MS)
    const hidden   = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'

    function scheduleNext() {
      clearTimeout(pollRef.current)
      if (stopped || hidden()) return
      pollRef.current = setTimeout(async () => {
        await load()
        scheduleNext()
      }, interval())
    }

    function onVisibility() {
      if (hidden()) {
        clearTimeout(pollRef.current)
        return
      }
      // Shown again: refresh now if the last reading is older than one
      // interval, then resume the normal cadence.
      if (Date.now() - lastFetchAt >= interval()) load().then(scheduleNext)
      else scheduleNext()
    }

    if (!hidden()) load()
    scheduleNext()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stopped = true
      clearTimeout(pollRef.current)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  return <LivePricesContext.Provider value={prices}>{children}</LivePricesContext.Provider>
}

// Returns the shared live PriceData, re-rendering whenever the provider's
// poll resolves. The caller's own initial/SSR value should still be used for
// the very first paint (this context starts out equal to whatever
// initialPrices the root layout loaded, which may differ by a few seconds
// from a page's own SSR snapshot — both come from the same underlying
// source, so this is not a correctness gap).
export function useLivePrices(): PriceData | null {
  return useContext(LivePricesContext)
}
