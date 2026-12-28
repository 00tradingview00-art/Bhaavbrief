'use client'

import type { PriceData } from '@/lib/prices'
import { useLivePrices } from '@/components/LivePricesProvider'

// Reads the page's shared price poll, like CommodityTerminalGrid. Rendered from
// the snapshot alone, this tile kept the morning's rate all day while the ticker
// above it showed the live one (2026-12-28: 93.09 here, 93.37 there).
export default function UsdInrReading({ initialPrices }: { initialPrices: PriceData | null }) {
  const prices = useLivePrices() ?? initialPrices
  const usdinr = prices?.usdinr ?? 0
  const usdinrPct = prices?.usdinrChangePct ?? 0
  const usdinrUp = usdinrPct >= 0

  return (
    <>
      <div style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontSize: 22, fontWeight: 600, color: 'var(--ink)' }}>
        {usdinr > 0 ? usdinr.toFixed(2) : '—'}
      </div>
      <div style={{ fontSize: 11, color: usdinr > 0 ? (usdinrUp ? 'var(--up)' : 'var(--down)') : 'var(--ink-3)' }}>
        {usdinr > 0 ? (
          <>
            {usdinrUp ? '+' : ''}{usdinrPct.toFixed(2)}% —{' '}
            {/* Matches components/markets/MarketsClient.tsx's exact wording for the
                same USDINR direction, so the same fact reads identically on both pages. */}
            {usdinrUp
              ? 'a weaker rupee amplifies MCX gains from global commodity price moves today.'
              : 'a stronger rupee dampens MCX gains from global commodity price moves today.'}
          </>
        ) : 'Unavailable'}
      </div>
    </>
  )
}
