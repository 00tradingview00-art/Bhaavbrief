'use client'
import React, { useState, useEffect, useRef } from 'react'
import { useLivePrices } from '@/components/LivePricesProvider'
import Link from 'next/link'
import type { PriceData, MCXData } from '@/lib/prices'
import type { EIAResponse } from '@/lib/eia'
import EIACard from '@/components/EIACard'
import Sparkline from '@/components/ui/Sparkline'
import Pill from '@/components/ui/Pill'
import WatchlistStar from '@/components/terminal/WatchlistStar'
import type { CoreInstrument, TerminalInstrumentData } from '@/lib/terminalData'
import { REPO_RATE_PCT } from '@/lib/rbiRepoRate'
import type { BriefMeta } from '@/lib/briefs'
import RecentBriefsList from '@/components/brief/RecentBriefsList'
import { istParts, mcxCloseLabelIST } from '@/scripts/lib/mcxHours.js'

// ── Formatting helpers ────────────────────────────────────────────────────────

function fmtINR(v: number, dec = 0): string {
  if (!v) return '—'
  return `₹${v.toLocaleString('en-IN', { minimumFractionDigits: dec, maximumFractionDigits: dec })}`
}
function fmtUSD(v: number, dec = 2): string {
  if (!v) return '—'
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec })}`
}
function fmtPct(p: number): string {
  return `${p >= 0 ? '+' : ''}${p.toFixed(2)}%`
}
function fmtVol(v: number): string {
  if (!v) return '—'
  if (v >= 100000) return `${(v / 100000).toFixed(1)}L`
  if (v >= 1000)   return `${(v / 1000).toFixed(1)}K`
  return v.toLocaleString('en-IN')
}
function daysToExpiry(expiry: string): string {
  if (!expiry) return ''
  const days = Math.ceil((new Date(expiry).getTime() - Date.now()) / 86400000)
  if (days < 0) return 'Expired'
  if (days === 0) return 'Exp: Today'
  return `Exp: ${days}d`
}
function shortExpiry(expiry: string): string {
  if (!expiry) return ''
  return new Date(expiry).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' })
}
function isMCXOpen(): boolean {
  const now = new Date()
  const day = now.getUTCDay() // 0=Sun, 6=Sat
  if (day === 0 || day === 6) return false
  const m = now.getUTCHours() * 60 + now.getUTCMinutes()
  return m >= 210 && m <= 1080
}

// ── Card config ───────────────────────────────────────────────────────────────

const CARDS = [
  { key: 'gold',      label: 'MCX Gold',      unit: '/10g',   fmtP: (v: number) => fmtINR(v),     href: '/commodities/gold'        },
  { key: 'silver',    label: 'MCX Silver',    unit: '/kg',    fmtP: (v: number) => fmtINR(v),     href: '/commodities/silver'      },
  { key: 'crude',     label: 'MCX Crude',     unit: '/bbl',   fmtP: (v: number) => fmtINR(v),     href: '/commodities/crude-oil'   },
  { key: 'copper',    label: 'MCX Copper',    unit: '/kg',    fmtP: (v: number) => fmtINR(v, 2),  href: '/commodities/copper'      },
  { key: 'natgas',    label: 'MCX Nat Gas',   unit: '/mmBtu', fmtP: (v: number) => fmtINR(v, 2),  href: '/commodities/natural-gas' },
  { key: 'zinc',      label: 'MCX Zinc',      unit: '/kg',    fmtP: (v: number) => fmtINR(v, 2),  href: '/commodities/zinc'        },
  { key: 'lead',      label: 'MCX Lead',      unit: '/kg',    fmtP: (v: number) => fmtINR(v, 2),  href: '/commodities/lead'        },
  { key: 'aluminium', label: 'MCX Aluminium', unit: '/kg',    fmtP: (v: number) => fmtINR(v, 2),  href: '/commodities/aluminium'   },
  { key: 'nickel',    label: 'MCX Nickel',    unit: '/kg',    fmtP: (v: number) => fmtINR(v),     href: '/commodities/nickel'      },
  { key: 'electricity', label: 'MCX Electricity', unit: '/MWh', fmtP: (v: number) => fmtINR(v),   href: '/commodities/electricity' },
]

const OPTIONS_HREF: Record<CoreInstrument, string> = {
  GOLD: '/options/gold',
  SILVER: '/options/silver',
  CRUDEOIL: '/options/crude-oil',
  NATURALGAS: '/options/natural-gas',
  COPPER: '/options/copper',
}

// ── Sub-components ────────────────────────────────────────────────────────────

function RangeBar({ low, high, current, isUp }: { low: number; high: number; current: number; isUp: boolean }) {
  if (!low || !high || low >= high) return null
  const pct = Math.max(0, Math.min(100, ((current - low) / (high - low)) * 100))
  const color = isUp ? 'var(--up)' : 'var(--down)'
  return (
    <div style={{ margin: '10px 0 8px' }}>
      <div style={{ position: 'relative', height: 3, background: 'var(--border)', borderRadius: 2 }}>
        <div style={{ position: 'absolute', left: 0, width: `${pct}%`, height: '100%', background: color, borderRadius: 2, opacity: 0.6 }} />
        <div style={{
          position: 'absolute', left: `${pct}%`, transform: 'translateX(-50%)',
          width: 9, height: 9, borderRadius: '50%', background: color, top: -3, border: '2px solid var(--surface)',
        }} />
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4, fontSize: 10, color: 'var(--ink-4)', fontFamily: 'var(--font-sans)' }}>
        <span>L {fmtINR(low)}</span>
        <span>H {fmtINR(high)}</span>
      </div>
    </div>
  )
}

function PriceCard({
  cfg, data, flashing, closes, slug,
}: {
  cfg: typeof CARDS[0]
  data: MCXData
  flashing: boolean
  closes?: number[]
  slug: string
}) {
  const isUp       = data.mcxChangePct >= 0
  const hasKite    = data.mcxHigh > 0
  const hasChangePct = data.mcxPrevClose > 0
  const color      = isUp ? 'var(--up)' : 'var(--down)'

  return (
    <div style={{
      background: flashing ? (isUp ? '#f0fdf4' : '#fff1f0') : 'var(--surface)',
      borderTop: `1px solid ${flashing ? color : 'var(--border)'}`,
      borderRight: `1px solid ${flashing ? color : 'var(--border)'}`,
      borderBottom: `1px solid ${flashing ? color : 'var(--border)'}`,
      borderLeft: `3px solid ${data.mcx > 0 ? color : 'var(--border)'}`,
      borderRadius: 4,
      padding: '14px 16px',
      transition: 'background 0.5s ease, border-color 0.5s ease',
      cursor: 'pointer',
    }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span style={{ fontSize: 10, fontWeight: 600, letterSpacing: '0.5px', textTransform: 'uppercase', color: 'var(--ink-3)' }}>
            {cfg.label}
          </span>
          <WatchlistStar instrumentKey={slug} />
        </span>
        {hasChangePct ? (
          <Pill tone={isUp ? 'up' : 'down'} size="xs" style={{ fontWeight: 600 }}>
            {isUp ? '▲' : '▼'} {fmtPct(data.mcxChangePct)}
          </Pill>
        ) : data.mcx > 0 ? (
          <Pill tone="neutral" size="xs" style={{ fontWeight: 600, letterSpacing: '0.3px', textTransform: 'uppercase' }}>
            Prev close
          </Pill>
        ) : null}
      </div>

      {/* Price + sparkline */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ fontFamily: 'var(--font-sans)', fontSize: 22, fontWeight: 600, color: 'var(--ink)', lineHeight: 1, marginBottom: 2 }}>
          {data.mcx > 0 ? cfg.fmtP(data.mcx) : '—'}
        </div>
        {closes && closes.length >= 2 && <Sparkline closes={closes} size="card" trendUp={isUp} />}
      </div>
      <div style={{ fontSize: 10, color: 'var(--ink-4)', marginBottom: hasKite ? 10 : 0 }}>
        {data.mcxChange !== 0 && (
          <span style={{ color, marginRight: 4 }}>
            {data.mcxChange > 0 ? '+' : '−'}{fmtINR(Math.abs(data.mcxChange))}
          </span>
        )}
        {cfg.unit}
      </div>

      {/* OHLC — only when Kite is live */}
      {hasKite && (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2px 8px', marginTop: 8 }}>
            {[
              { l: 'O', v: data.mcxOpen },
              { l: 'H', v: data.mcxHigh },
              { l: 'L', v: data.mcxLow },
              { l: 'PC', v: data.mcxPrevClose },
            ].map(({ l, v }) => (
              <div key={l} style={{ display: 'flex', gap: 4, alignItems: 'baseline' }}>
                <span style={{ fontSize: 10, fontWeight: 600, color: 'var(--ink-4)', letterSpacing: '0.3px', minWidth: 10 }}>{l}</span>
                <span style={{ fontFamily: 'var(--font-sans)', fontSize: 11, color: 'var(--ink-2)' }}>{cfg.fmtP(v)}</span>
              </div>
            ))}
          </div>

          <RangeBar low={data.mcxLow} high={data.mcxHigh} current={data.mcx} isUp={isUp} />

          {/* Volume + OI */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, marginBottom: 8 }}>
            <div style={{ background: 'var(--surface-2)', borderRadius: 4, padding: '5px 8px' }}>
              <div style={{ fontSize: 10, color: 'var(--ink-4)', fontWeight: 500, letterSpacing: '0.3px', textTransform: 'uppercase', marginBottom: 2 }}>Volume</div>
              <div style={{ fontFamily: 'var(--font-sans)', fontSize: 12, fontWeight: 600, color: 'var(--ink)' }}>{fmtVol(data.mcxVolume)}</div>
            </div>
            <div style={{ background: 'var(--surface-2)', borderRadius: 4, padding: '5px 8px' }}>
              <div style={{ fontSize: 10, color: 'var(--ink-4)', fontWeight: 500, letterSpacing: '0.3px', textTransform: 'uppercase', marginBottom: 2 }}>Open Int.</div>
              <div style={{ fontFamily: 'var(--font-sans)', fontSize: 12, fontWeight: 600, color: 'var(--ink)' }}>{fmtVol(data.mcxOI)}</div>
            </div>
          </div>

        </>
      )}

      {/* Footer — always visible */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 8, borderTop: '1px solid var(--border)', marginTop: hasKite ? 0 : 10 }}>
        <span style={{ fontFamily: 'var(--font-sans)', fontSize: 10, color: 'var(--ink-4)', letterSpacing: '0.3px' }}>
          {hasKite && data.mcxSymbol ? data.mcxSymbol : ''}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {hasKite && data.mcxExpiry && (
            <Pill tone="gold" size="xs">
              {daysToExpiry(data.mcxExpiry)} · {shortExpiry(data.mcxExpiry)}
            </Pill>
          )}
          <span style={{ fontSize: 10, color: 'var(--ink-4)' }}>Chart & analysis →</span>
        </div>
      </div>
    </div>
  )
}

// ── Section header ────────────────────────────────────────────────────────────

function SectionHeader({ label, right }: { label: string; right?: React.ReactNode }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      borderBottom: '1px solid var(--border)', paddingBottom: 8, marginBottom: 14,
    }}>
      <span style={{ fontFamily: 'var(--font-sans)', fontSize: 10, fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--ink-3)' }}>
        {label}
      </span>
      {right}
    </div>
  )
}

function optionsSignal(pcr: number | null) {
  if (pcr === null) return { label: 'Unavailable', tone: 'neutral' as const }
  if (pcr > 1.2) return { label: 'Put-heavy', tone: 'up' as const }
  if (pcr < 0.8) return { label: 'Call-heavy', tone: 'down' as const }
  return { label: 'Balanced', tone: 'neutral' as const }
}

function OptionsSnapshot({ data }: { data: Record<CoreInstrument, TerminalInstrumentData | null> }) {
  const rows = (Object.entries(data) as [CoreInstrument, TerminalInstrumentData | null][]).filter(([, item]) => item)
  return (
    <section className="bb-markets-options" aria-labelledby="options-snapshot-heading">
      <div className="bb-markets-options__header">
        <div>
          <span className="bb-section-label">Options intelligence</span>
          <h2 id="options-snapshot-heading">Positioning at a glance</h2>
          <p>Live PCR, implied volatility and expiry reference points.</p>
        </div>
        <Link href="/options" className="bb-options-link">Open chain <span aria-hidden="true">→</span></Link>
      </div>
      {rows.length ? (
        <div className="bb-options-list" role="list">
          {rows.map(([instrument, item]) => {
            const signal = optionsSignal(item!.pcr)
            return (
              <Link key={instrument} href={OPTIONS_HREF[instrument]} className="bb-options-row" role="listitem">
                <span className="bb-options-row__name">{item!.label}<small>Nearest expiry</small></span>
                <span><small>PCR</small><strong>{item!.pcr === null ? '—' : item!.pcr.toFixed(2)}</strong></span>
                <span><small>iVIX</small><strong>{item!.ivix === null ? '—' : `${item!.ivix.toFixed(1)}%`}</strong></span>
                <Pill tone={signal.tone} size="xs">{signal.label}</Pill>
              </Link>
            )
          })}
        </div>
      ) : (
        <div className="bb-options-unavailable">Options data is temporarily unavailable. <Link href="/options">Open the options desk</Link>.</div>
      )}
    </section>
  )
}

// ── Main MarketsClient ────────────────────────────────────────────────────────

export default function MarketsClient({ initialPrices, eiaData, sparklines, optionsData, recentBriefs }: { initialPrices: PriceData | null; eiaData?: EIAResponse; sparklines?: Record<string, number[]>; optionsData?: Record<CoreInstrument, TerminalInstrumentData | null>; recentBriefs?: BriefMeta[] }) {
  // Reads the shared poll (one fetch for the whole page tree, see
  // LivePricesProvider in app/layout.tsx) rather than running its own — this
  // used to poll independently, which on /markets meant two near-simultaneous
  // requests to /api/prices per page view (this + the global TickerStrip),
  // tripping the route's rate limit in production (2026-11-20).
  const live                    = useLivePrices()
  const prices                  = live ?? initialPrices
  const [flashing, setFlashing] = useState(false)
  const marketOpen              = prices?.marketOpen ?? isMCXOpen()
  const seenUpdatedAt           = useRef<string | undefined>(initialPrices?.updatedAt)

  useEffect(() => {
    // Flash the price cards whenever the shared poll delivers a genuinely new
    // reading (not on first mount, when `live` is just catching up to
    // whatever initialPrices already showed).
    if (!live?.updatedAt || live.updatedAt === seenUpdatedAt.current) return
    seenUpdatedAt.current = live.updatedAt
    setFlashing(true)
    const t = setTimeout(() => setFlashing(false), 600)
    return () => clearTimeout(t)
  }, [live?.updatedAt])

  const p = prices

  return (
    <div>
      {/* ── Page header ── */}
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: 24, flexWrap: 'wrap', gap: '12px 16px' }}>
        <div>
          <h1 style={{ fontFamily: 'var(--font-serif)', fontSize: 'clamp(22px, 4vw, 28px)', fontWeight: 500, color: 'var(--ink)', margin: '0 0 4px' }}>
            Markets
          </h1>
          <p style={{ fontSize: 15, color: 'var(--ink-3)', margin: 0 }}>
            MCX live quotes · COMEX · NYMEX reference prices
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <Pill tone={marketOpen ? 'up' : 'neutral'} size="sm" style={{ fontWeight: 600 }}>
            {marketOpen ? '● MCX Open' : '○ MCX Closed'}
          </Pill>
          <span style={{ fontSize: 11, color: prices?.snapshotStale ? '#C87000' : 'var(--ink-4)' }}>
            {prices?.generatedAtIST
              ? `as of ${prices.generatedAtIST}`
              : prices?.updatedAt
              ? `as of ${new Date(prices.updatedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false })} IST`
              : '—'}
            {prices?.snapshotStale && ' · data delayed'}
          </span>
        </div>
      </div>

      {p?.holidayNote && (
        <div style={{
          fontSize: 12, color: 'var(--ink-3)', background: 'var(--surface)',
          border: '1px solid var(--border)', borderRadius: 4, padding: '8px 12px',
          marginBottom: 20, marginTop: -8,
        }}>
          {marketOpen ? '◐ Partial trading holiday — ' : '○ Trading holiday — '}{p.holidayNote}
        </div>
      )}

      {/* ── MCX Futures ── */}
      <SectionHeader label="MCX Futures" right={
        <span style={{ fontFamily: 'var(--font-sans)', fontSize: 10, color: 'var(--ink-4)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          {marketOpen ? 'Live · refreshed every 10s' : 'Market closed'}
        </span>
      } />
      <div className="markets-card-grid" style={{ display: 'grid', gap: 12, marginBottom: 32 }}>
        {CARDS.map(cfg => {
          const data = p?.[cfg.key as keyof PriceData] as MCXData | undefined
          if (!data) return (
            <Link key={cfg.key} href={cfg.href} style={{ textDecoration: 'none' }}>
              <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 4, padding: '14px 16px', minHeight: 80, cursor: 'pointer', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                <span style={{ fontSize: 10, fontWeight: 600, letterSpacing: '0.5px', textTransform: 'uppercase', color: 'var(--ink-4)', marginBottom: 8, display: 'block' }}>{cfg.label}</span>
                <span style={{ fontFamily: 'var(--font-sans)', fontSize: 18, fontWeight: 600, color: 'var(--ink-4)' }}>—</span>
                <span style={{ fontSize: 10, color: 'var(--ink-4)', marginTop: 4 }}>awaiting data</span>
              </div>
            </Link>
          )
          return (
            <Link key={cfg.key} href={cfg.href} style={{ textDecoration: 'none' }}>
              <PriceCard cfg={cfg} data={data} flashing={flashing} closes={sparklines?.[cfg.key]} slug={cfg.href.split('/').pop()!} />
            </Link>
          )
        })}
      </div>

      {optionsData && <OptionsSnapshot data={optionsData} />}

      {/* ── Currencies & Rates ── */}
      <SectionHeader label="Currencies & Rates" />
      <div className="markets-card-grid" style={{ display: 'grid', gap: 12, marginBottom: 32 }}>
        {([
          { key: 'usdinr', label: 'USD / INR', decimals: 4, unit: 'per USD'     },
          { key: 'eurinr', label: 'EUR / INR', decimals: 4, unit: 'per EUR'     },
          { key: 'gbpinr', label: 'GBP / INR', decimals: 4, unit: 'per GBP'     },
          { key: 'jpyinr', label: 'JPY / INR', decimals: 4, unit: 'per 100 JPY' },
        ] as { key: string; label: string; decimals: number; unit: string }[]).map(cfg => {
          const fx = p?.currencies?.[cfg.key as keyof typeof p.currencies]
          const ltp = fx?.ltp ?? (cfg.key === 'usdinr' ? p?.usdinr : 0) ?? 0
          const pct = fx?.changePct ?? (cfg.key === 'usdinr' ? p?.usdinrChangePct : 0) ?? 0
          const isUp = pct >= 0
          return (
            <div key={cfg.key} style={{
              background: flashing ? (isUp ? '#f0fdf4' : '#fff1f0') : 'var(--surface)',
              border: `1px solid ${flashing ? (isUp ? 'var(--up)' : 'var(--down)') : 'var(--border)'}`,
              borderRadius: 4, padding: '14px 16px',
              transition: 'background 0.5s ease, border-color 0.5s ease',
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span style={{ fontSize: 10, fontWeight: 600, letterSpacing: '0.5px', textTransform: 'uppercase', color: 'var(--ink-3)' }}>
                  {cfg.label}
                </span>
                {ltp > 0 && (
                  <Pill tone={isUp ? 'up' : 'down'} size="xs" style={{ fontWeight: 600 }}>
                    {isUp ? '▲' : '▼'} {fmtPct(pct)}
                  </Pill>
                )}
              </div>
              <div style={{ fontFamily: 'var(--font-sans)', fontSize: 22, fontWeight: 600, color: 'var(--ink)', lineHeight: 1, marginBottom: 2 }}>
                {ltp > 0 ? `₹${ltp.toLocaleString('en-IN', { minimumFractionDigits: cfg.decimals, maximumFractionDigits: cfg.decimals })}` : '—'}
              </div>
              {fx?.open && fx.open > 0 ? (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2px 8px', marginTop: 8 }}>
                  {[{ l: 'O', v: fx.open }, { l: 'H', v: fx.high }, { l: 'L', v: fx.low }, { l: 'PC', v: fx.prevClose }].map(({ l, v }) => (
                    <div key={l} style={{ display: 'flex', gap: 4, alignItems: 'baseline' }}>
                      <span style={{ fontSize: 10, fontWeight: 600, color: 'var(--ink-4)', minWidth: 10 }}>{l}</span>
                      <span style={{ fontFamily: 'var(--font-sans)', fontSize: 11, color: 'var(--ink-2)' }}>₹{v.toFixed(cfg.decimals)}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ fontSize: 10, color: 'var(--ink-4)' }}>{cfg.unit}</div>
              )}
              {fx?.symbol && (
                <div style={{ fontSize: 10, fontFamily: 'var(--font-sans)', color: 'var(--ink-4)', marginTop: 8 }}>{fx.symbol}</div>
              )}
              {cfg.key === 'usdinr' && ltp > 0 && (
                <div style={{ fontSize: 11, color: 'var(--ink-3)', marginTop: 8, lineHeight: 1.4, borderTop: '1px solid var(--border)', paddingTop: 8 }}>
                  {isUp
                    ? 'A weaker rupee amplifies MCX gains from global commodity price moves today.'
                    : 'A stronger rupee dampens MCX gains from global commodity price moves today.'}
                </div>
              )}
            </div>
          )
        })}

        {/* RBI Repo Rate */}
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 4, padding: '14px 16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Pill tone="energy" size="xs" style={{ fontWeight: 700 }}>RBI</Pill>
              <span style={{ fontSize: 10, fontWeight: 600, letterSpacing: '0.5px', textTransform: 'uppercase', color: 'var(--ink-3)' }}>Repo Rate</span>
            </div>
          </div>
          <div style={{ fontFamily: 'var(--font-sans)', fontSize: 22, fontWeight: 600, color: 'var(--ink)', lineHeight: 1, marginBottom: 2 }}>
            {REPO_RATE_PCT.toFixed(2)}
          </div>
          <div style={{ fontSize: 10, color: 'var(--ink-4)' }}>%</div>
          <div style={{ fontSize: 10, color: 'var(--ink-4)', marginTop: 6 }}>Set by RBI MPC · not a live/streaming figure</div>
        </div>
      </div>

      {/* ── EIA Crude Inventory ── (relocated from homepage, Part 12 UI-02; EIACard renders its own "EIA Crude Stocks" header) */}
      {eiaData && (
        <div style={{ marginBottom: 32, maxWidth: 420 }}>
          <EIACard initialData={eiaData} />
        </div>
      )}

      {/* Keep heavyweight option-chain controls on their own route. This is
          particularly important on mobile, where a price-board visit should
          not hydrate a full options application below the fold. */}
      <Link href="/options" className="bb-market-options-cta">
        <span><strong>Options intelligence</strong><small>Explore iVIX, PCR, Greeks and expiry context</small></span>
        <b aria-hidden="true">→</b>
      </Link>

      {/* ── Subscribe CTA ── */}
      <div style={{
        background: 'var(--surface)', border: '1px solid var(--border)',
        borderRadius: 4, padding: '18px 24px', marginBottom: 28,
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        flexWrap: 'wrap', gap: 16,
      }}>
        <div>
          <div style={{ fontFamily: 'var(--font-serif)', fontSize: 16, fontWeight: 500, color: 'var(--ink)', marginBottom: 4 }}>
            Get the MCX morning brief — free
          </div>
          <div style={{ fontSize: 15, color: 'var(--ink-3)' }}>
            Gold, crude, silver — why prices are moving, before the session finds direction.
          </div>
        </div>
        <Link
          href="/briefs"
          style={{
            display: 'inline-block', padding: '10px 20px',
            background: 'var(--ink)', color: '#fff',
            borderRadius: 4, fontSize: 15, fontWeight: 600,
            textDecoration: 'none', flexShrink: 0, letterSpacing: '0.02em',
          }}
        >
          Read latest brief →
        </Link>
      </div>

      <RecentBriefsList briefs={recentBriefs ?? []} heading="Recent Briefs" />

      {/* ── Global Reference ── */}
      <div style={{ marginBottom: 4 }}>
        <SectionHeader label="Global Reference" right={
          <span style={{ fontFamily: 'var(--font-sans)', fontSize: 10, color: 'var(--ink-4)' }}>15-min delayed</span>
        } />
        <div className="markets-card-grid" style={{ display: 'grid', gap: 12 }}>
          {p && ([
            { label: 'COMEX Gold',   exch: 'COMEX', price: p.comexGold,   pct: p.goldComexPct,   unit: '/oz',    fmt: (v: number) => fmtUSD(v, 0) },
            { label: 'COMEX Silver', exch: 'COMEX', price: p.comexSilver, pct: p.silverComexPct, unit: '/oz',    fmt: (v: number) => fmtUSD(v, 3) },
            { label: 'WTI Crude',    exch: 'NYMEX', price: p.wti,         pct: p.crudePct,       unit: '/bbl',   fmt: fmtUSD },
            { label: 'Henry Hub',    exch: 'NYMEX', price: p.henryHub,    pct: p.gasPct,         unit: '/mmBtu', fmt: fmtUSD },
          ] as { label: string; exch: string; price: number | undefined; pct: number | null | undefined; unit: string; fmt: (v: number) => string }[]).map(({ label, exch, price, pct, unit, fmt }) => {
            const isUp = (pct ?? 0) >= 0
            const EXCH_STYLE: Record<string, { bg: string; color: string }> = {
              COMEX: { bg: '#EEF2FF', color: '#3730A3' },
              NYMEX: { bg: '#F5F3FF', color: '#6D28D9' },
              RBI:   { bg: '#FFF3E0', color: '#B45309' },
            }
            const exStyle = EXCH_STYLE[exch] ?? { bg: 'var(--surface-2)', color: 'var(--ink-3)' }
            return (
              <div key={label} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 4, padding: '14px 16px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Pill tone="neutral" size="xs" style={{ background: exStyle.bg, color: exStyle.color, border: 'none', fontWeight: 700 }}>{exch}</Pill>
                    <span style={{ fontSize: 10, fontWeight: 600, letterSpacing: '0.3px', textTransform: 'uppercase', color: 'var(--ink-3)' }}>{label}</span>
                  </div>
                  {pct != null && (price ?? 0) > 0 && (
                    <Pill tone={isUp ? 'up' : 'down'} size="xs" style={{ fontWeight: 600 }}>
                      {isUp ? '▲' : '▼'} {fmtPct(pct)}
                    </Pill>
                  )}
                </div>
                <div style={{ fontFamily: 'var(--font-sans)', fontSize: 22, fontWeight: 600, color: 'var(--ink)', lineHeight: 1, marginBottom: 2 }}>
                  {(price ?? 0) > 0 ? fmt(price ?? 0) : '—'}
                </div>
                <div style={{ fontSize: 10, color: 'var(--ink-4)' }}>{unit}</div>
              </div>
            )
          })}
        </div>
        <div style={{ fontSize: 10, color: 'var(--ink-4)', lineHeight: 1.7, marginTop: 12 }}>
          MCX prices: live during market hours, refreshed every 10s · Global: 15-min delayed · MCX hours: 9 AM – {mcxCloseLabelIST(istParts().date)} IST
        </div>
      </div>
    </div>
  )
}
