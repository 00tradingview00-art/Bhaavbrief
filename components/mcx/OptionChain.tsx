'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useState, useEffect, useCallback, useRef, Suspense } from 'react'
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine } from 'recharts'
import { computeIVRegime, liveAtmIV, type IVRegime } from '@/lib/ivAnalysis'
import { daysToExpiry, expectedMoveToExpiry } from '@/lib/expectedMove'
import { formatRemaining, formatIST, formatAsOfIST } from '@/lib/formatTime'
import { useIVHistory } from '@/lib/useIVHistory'
import { useIsPro } from '@/lib/useIsPro'
import IVSkewChart from './IVSkewChart'
import ProBlurGate from '@/components/ProBlurGate'
import InfoTip from '@/components/ui/InfoTip'

function useIsMobile(breakpoint = 640) {
  const [isMobile, setIsMobile] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${breakpoint}px)`)
    const update = () => setIsMobile(mq.matches)
    update()
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [breakpoint])
  return isMobile
}

const INSTRUMENTS = [
  { key: 'GOLD',       label: 'Gold'           },
  { key: 'GOLDM',      label: 'Gold Mini'      },
  { key: 'SILVER',     label: 'Silver'         },
  { key: 'SILVERM',    label: 'Silver Mini'    },
  { key: 'CRUDEOIL',   label: 'Crude Oil'      },
  { key: 'CRUDEOILM',  label: 'Crude Oil Mini' },
  { key: 'NATURALGAS', label: 'Nat Gas'        },
  { key: 'COPPER',     label: 'Copper'         },
]

// ── Types ─────────────────────────────────────────────────────────────────────

type QuoteTier = 'LIVE' | 'STALE' | 'JUNK'
interface OptionSide {
  symbol: string|null; ltp: number; absChng: number; oi: number
  oiChange: number; volume: number; iv: number|null
  bid: number|null; ask: number|null; tier: QuoteTier
  delta: number|null; gamma: number|null; theta: number|null; vega: number|null
}
interface ChainRow {
  strike: number; isATM: boolean; isITM_CE: boolean; isITM_PE: boolean
  CE: OptionSide; PE: OptionSide
}
interface AAVResult {
  '5d': number|null; '10d': number|null; '20d': number|null; '40d': number|null; '60d': number|null
}
interface OptionsData {
  instrument: string; expiry: string; expiries: string[]
  futurePrice: number; maxPain: number; pcr: number
  // Optional: last-known-good cached payloads from before this field existed won't carry it
  futureChange?: number|null; futureChangePct?: number|null
  ivix: number|null; aav: AAVResult; volPremium: number|null
  marketOpen: boolean; chain: ChainRow[]; lastUpdated: string
  riskFreeRate: number; riskFreeRateAsOf: string
  stale?: boolean; nextOpenAt?: string | null
  // Optional: last-known-good cached payloads from before this field existed won't carry it
  feedAgeSeconds?: number | null; feedStale?: boolean
}

// ── Formatters ────────────────────────────────────────────────────────────────

const numStyle: React.CSSProperties = { fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums' }

const fmtINR = (n: number|null|undefined, dec = 0) =>
  n == null || isNaN(n) ? '·' : '₹' + Number(n).toLocaleString('en-IN', { minimumFractionDigits: dec, maximumFractionDigits: dec })

const fmtN = (n: number|null|undefined, dec = 2) =>
  n == null || isNaN(n) ? '·' : Number(n).toLocaleString('en-IN', { minimumFractionDigits: dec, maximumFractionDigits: dec })

const fmtOI = (n: number) =>
  !n ? '·' : n >= 100000 ? (n / 100000).toFixed(1) + 'L' : n >= 1000 ? (n / 1000).toFixed(1) + 'K' : String(n)

const fmtChng = (n: number) =>
  n > 0 ? `+${fmtN(n)}` : n < 0 ? fmtN(n) : '·'

const fmtOIChng = (n: number) =>
  n > 0 ? `+${fmtOI(n)}` : n < 0 ? `-${fmtOI(Math.abs(n))}` : '·'

// Best bid/ask in one compact cell — illiquid far strikes commonly have no
// depth at all, which is expected (thin MCX options liquidity away from ATM),
// not a data bug.
const fmtBidAsk = (bid: number|null, ask: number|null) =>
  bid == null && ask == null ? '·' : `${bid != null ? fmtN(bid) : '·'} / ${ask != null ? fmtN(ask) : '·'}`

// ── Design tokens ─────────────────────────────────────────────────────────────

const C = {
  ink:     'var(--ink)',
  ink2:    'var(--ink-2)',
  ink3:    'var(--ink-3)',
  ink4:    'var(--ink-4)',
  surf:    'var(--surface)',
  surf2:   'var(--surface-2)',
  surf3:   'var(--surface-3)',
  bdr:     'var(--border)',
  bdr2:    'var(--border-2)',
  gold:    'var(--gold)',
  goldPl:  'var(--gold-pale)',
  up:      'var(--up)',
  upBg:    'var(--up-bg)',
  dn:      'var(--down)',
  dnBg:    'var(--down-bg)',
  sans:    'var(--font-sans)',
}

// ── Shared cell padding ───────────────────────────────────────────────────────

const PAD: React.CSSProperties = { padding: '8px 10px' }
const ITM_BG = C.goldPl

// ── Column header ─────────────────────────────────────────────────────────────

function TH({ children, align = 'right', extra }: { children: React.ReactNode; align?: 'left'|'right'|'center'; extra?: React.CSSProperties }) {
  return (
    <th style={{
      ...PAD, textAlign: align, fontSize: 11, fontWeight: 500, color: C.ink3,
      fontFamily: C.sans, letterSpacing: '0.02em', whiteSpace: 'nowrap',
      background: C.surf2, borderBottom: `1px solid ${C.bdr}`, ...extra,
    }}>{children}</th>
  )
}

// ── Data cells ────────────────────────────────────────────────────────────────

function Td({ children, align = 'right', bg, bold, color, small }: {
  children: React.ReactNode; align?: 'left'|'right'|'center'
  bg?: string; bold?: boolean; color?: string; small?: boolean
}) {
  return (
    <td style={{
      ...PAD, textAlign: align, background: bg ?? 'transparent',
      ...numStyle, fontSize: small ? 12 : 13,
      fontWeight: bold ? 600 : 400,
      color: color ?? C.ink2,
    }}>{children}</td>
  )
}

// ── OI bar ────────────────────────────────────────────────────────────────────

function OIBar({ oi, max, side }: { oi: number; max: number; side: 'CE'|'PE' }) {
  const pct = max > 0 ? Math.min((oi / max) * 100, 100) : 0
  return (
    <div style={{ height: 2, background: C.bdr, borderRadius: 1, marginTop: 3, overflow: 'hidden', position: 'relative' }}>
      <div style={{ position: 'absolute', top: 0, height: '100%', width: `${pct}%`, background: side === 'CE' ? C.dn : C.up, borderRadius: 1, [side === 'CE' ? 'right' : 'left']: 0 }} />
    </div>
  )
}

// ── OI concentration map ──────────────────────────────────────────────────────

function OIConcentrationChart({ chain }: { chain: ChainRow[] }) {
  const top = [...chain]
    .sort((a, b) => (b.CE.oi + b.PE.oi) - (a.CE.oi + a.PE.oi))
    .slice(0, 6)
    .sort((a, b) => a.strike - b.strike)
  const max = Math.max(...top.flatMap(r => [r.CE.oi, r.PE.oi]), 1)

  if (!top.length) return null

  return (
    <div style={{ padding: '8px 14px', borderBottom: `1px solid ${C.bdr}`, background: C.surf }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
        <span style={{ fontSize: 9, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: C.ink4, fontFamily: C.sans }}>
          OI Concentration
        </span>
        <div style={{ display: 'flex', gap: 10, fontSize: 9, color: C.ink3, fontFamily: C.sans }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
            <span style={{ display: 'inline-block', width: 6, height: 6, background: C.dn, borderRadius: 1 }} />Calls
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
            <span style={{ display: 'inline-block', width: 6, height: 6, background: C.up, borderRadius: 1 }} />Puts
          </span>
        </div>
      </div>
      {top.map(row => {
        const cePct = max > 0 ? (row.CE.oi / max) * 100 : 0
        const pePct = max > 0 ? (row.PE.oi / max) * 100 : 0
        return (
          <div
            key={row.strike}
            title={`${row.strike.toLocaleString('en-IN')} — CE OI ${row.CE.oi.toLocaleString('en-IN')} · PE OI ${row.PE.oi.toLocaleString('en-IN')}`}
            style={{ display: 'grid', gridTemplateColumns: '1fr 62px 1fr', alignItems: 'center', gap: 4, padding: '1px 0' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 4, minWidth: 0 }}>
              <span style={{ fontSize: 9, color: C.ink3, ...numStyle, flexShrink: 0 }}>{fmtOI(row.CE.oi)}</span>
              <div style={{ flex: 1, display: 'flex', justifyContent: 'flex-end', minWidth: 0 }}>
                <div style={{ height: 6, width: `${cePct}%`, background: C.dn, borderRadius: '2px 0 0 2px', opacity: row.isATM ? 1 : 0.7 }} />
              </div>
            </div>
            <div style={{ textAlign: 'center', fontSize: 10, fontWeight: row.isATM ? 700 : 600, color: row.isATM ? C.gold : C.ink2, ...numStyle }}>
              {row.strike.toLocaleString('en-IN')}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
              <div style={{ flex: 1, display: 'flex', justifyContent: 'flex-start', minWidth: 0 }}>
                <div style={{ height: 6, width: `${pePct}%`, background: C.up, borderRadius: '0 2px 2px 0', opacity: row.isATM ? 1 : 0.7 }} />
              </div>
              <span style={{ fontSize: 9, color: C.ink3, ...numStyle, flexShrink: 0 }}>{fmtOI(row.PE.oi)}</span>
            </div>
          </div>
        )
      })}
    </div>
  )
}

// ── Volatility — today + 10-day ATM IV trend ───────────────────────────────────

const IV_LINE = '#6941c6' // matches the iVIX pill's color — same metric, same hue

function fmtIVDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}

interface IVHistoryTooltipProps {
  active?:  boolean
  payload?: { payload: { date: string; iv: number } }[]
}

function IVHistoryTooltip({ active, payload }: IVHistoryTooltipProps) {
  if (!active || !payload?.length) return null
  const d = payload[0].payload
  return (
    <div style={{
      background: C.ink, color: '#fff', border: `1px solid ${C.bdr}`,
      padding: '6px 10px', borderRadius: 4, fontSize: 11, fontFamily: C.sans,
    }}>
      <div style={{ opacity: 0.7, marginBottom: 2 }}>{fmtIVDate(d.date)}</div>
      <div style={{ fontWeight: 600, ...numStyle }}>{d.iv}%</div>
    </div>
  )
}

function IVHistoryChart({ chain, instrument }: { chain: ChainRow[]; instrument: string }) {
  // Today's live ATM IV — see liveAtmIV() in lib/ivAnalysis.ts for why this
  // must be LIVE-tier only and walk outward from ATM, not a naive average.
  const { iv: liveIV, atStrike: liveIVAtStrike, isExactATM: liveIVIsExactATM } = liveAtmIV(chain)

  const { history, loading: histLoading, error: histError } = useIVHistory(instrument)
  const regimeColors: Record<IVRegime['regime'], string> = { CHEAP: C.up, NORMAL: C.gold, RICH: C.dn }

  // Selectable trading-day window with data — real gaps (missed cron days)
  // are left as gaps, never interpolated or backfilled. The label names the
  // real available window even when fewer points exist than the selected
  // range (D-07: never claim more history than exists, same convention as
  // app/tools/mcx-iv-rank/page.tsx's chartTitle).
  const [ivRange, setIvRange] = useState<10 | 30 | 90>(10)
  const recent = history.slice(-ivRange)
  const ivValues = recent.map(d => d.iv)
  const minIV = ivValues.length ? Math.min(...ivValues) : 0
  const maxIV = ivValues.length ? Math.max(...ivValues) : 0
  const ivWindowLabel = recent.length < ivRange ? `${recent.length}-Day` : `${ivRange}-Day`
  const gradId = `grad-iv-${instrument}`

  // Percentile/rank/regime computed from the *same* windowed slice the chart
  // shows, not the full stored history — so switching 10D/30D/90D moves this
  // badge too, instead of leaving it stuck describing a different window
  // than what's plotted below it.
  const ivRegime: IVRegime | null = liveIV != null && recent.length > 0
    ? computeIVRegime(recent, liveIV)
    : null

  return (
    <div style={{ padding: '16px 14px', borderBottom: `1px solid ${C.bdr}`, background: C.surf }}>
      <div style={{ fontSize: 9, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: C.ink4, fontFamily: C.sans, marginBottom: 6 }}>
        Volatility — today
      </div>
      {liveIV != null ? (
        <>
          <div style={{ fontSize: 28, fontWeight: 600, color: IV_LINE, fontFamily: C.sans, ...numStyle }}>{liveIV}%</div>
          {!liveIVIsExactATM && (
            <div style={{ fontSize: 10, color: C.ink4, fontFamily: C.sans, marginTop: 2 }}>
              ATM strike had no live market — using nearest liquid strike (₹{liveIVAtStrike?.toLocaleString('en-IN')}) instead.
            </div>
          )}
        </>
      ) : (
        <div style={{ fontSize: 12, color: C.ink4, fontFamily: C.sans }}>No volatility data available right now.</div>
      )}

      {ivRegime && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
          marginTop: 8, padding: '6px 10px', borderRadius: 6,
          border: `1px solid ${regimeColors[ivRegime.regime]}`, background: C.surf2,
        }}>
          <span style={{
            background: regimeColors[ivRegime.regime], color: '#fff', fontFamily: C.sans,
            borderRadius: 4, padding: '1px 7px', fontWeight: 700, fontSize: 11,
          }}>
            {ivRegime.regime}
          </span>
          <span style={{ fontSize: 12, color: C.ink2, fontFamily: C.sans }}>{ivRegime.label}</span>
          <span style={{ fontSize: 12, color: C.ink4, fontFamily: C.sans }}>· IV Rank {ivRegime.ivRank}</span>
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, margin: '14px 0 6px' }}>
        <div style={{ fontSize: 9, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: C.ink4, fontFamily: C.sans }}>
          ATM IV — {ivWindowLabel}
        </div>
        <div role="tablist" aria-label="IV history range" style={{ display: 'flex', border: `1px solid ${C.bdr}`, borderRadius: 5, overflow: 'hidden' }}>
          {([10, 30, 90] as const).map(r => (
            <button
              key={r}
              type="button"
              role="tab"
              aria-selected={ivRange === r}
              onClick={() => setIvRange(r)}
              style={{
                fontSize: 10, fontWeight: 600, padding: '2px 7px', border: 'none', cursor: 'pointer',
                fontFamily: C.sans,
                background: ivRange === r ? IV_LINE : 'transparent',
                color: ivRange === r ? '#fff' : C.ink4,
              }}
            >
              {r}D
            </button>
          ))}
        </div>
      </div>

      {histLoading ? (
        <div style={{ fontSize: 11, color: C.ink4, fontFamily: C.sans }}>Loading…</div>
      ) : histError ? (
        <div style={{ fontSize: 11, color: C.ink4, fontFamily: C.sans }}>No volatility data available right now.</div>
      ) : recent.length < 2 ? (
        <div style={{ fontSize: 11, color: C.ink3, fontFamily: C.sans }}>ATM IV — trend chart returns once enough daily history has built up.</div>
      ) : (
        <div style={{ height: 130 }}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={recent} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%"   stopColor={IV_LINE} stopOpacity={0.18} />
                  <stop offset="100%" stopColor={IV_LINE} stopOpacity={0}    />
                </linearGradient>
              </defs>

              <XAxis dataKey="date" hide />
              <YAxis domain={[minIV * 0.98, maxIV * 1.02]} hide />

              <Tooltip
                content={<IVHistoryTooltip />}
                cursor={{ stroke: IV_LINE, strokeWidth: 1, strokeDasharray: '3 3' }}
              />

              <ReferenceLine
                y={recent[0].iv}
                stroke={C.bdr}
                strokeDasharray="2 4"
                strokeWidth={0.8}
              />

              <Area
                type="monotone"
                dataKey="iv"
                stroke={IV_LINE}
                strokeWidth={1.5}
                fill={`url(#${gradId})`}
                dot={{ r: 2.5, fill: IV_LINE, stroke: C.surf, strokeWidth: 1 }}
                activeDot={{ r: 3.5, fill: IV_LINE, stroke: '#fff', strokeWidth: 1.5 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  )
}

// ── Info tooltip ──────────────────────────────────────────────────────────────

// ── Metric pill in analytics bar ──────────────────────────────────────────────

function Pill({ label, value, color, onClick, expand, info }: {
  label: string; value: React.ReactNode; color?: string; onClick?: () => void; expand?: boolean; info?: string
}) {
  return (
    <div
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      aria-expanded={onClick && expand != null ? expand : undefined}
      onKeyDown={onClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick() } } : undefined}
      style={{
        cursor: onClick ? 'pointer' : 'default', display: 'flex', flexDirection: 'column',
        gap: 1, padding: '6px 14px', borderRight: `1px solid ${C.bdr}`, flexShrink: 0,
      }}
    >
      <span style={{ fontSize: 9, letterSpacing: '0.09em', textTransform: 'uppercase', color: C.ink4, fontFamily: C.sans, fontWeight: 700, display: 'flex', alignItems: 'center' }}>
        {label}{expand != null && <span style={{ marginLeft: 4 }}>{expand ? '▲' : '▼'}</span>}
        {info && <InfoTip text={info} />}
      </span>
      <span style={{ fontSize: 13, fontWeight: 600, color: color ?? C.ink, fontFamily: C.sans, ...numStyle, lineHeight: 1.2 }}>{value}</span>
    </div>
  )
}

function UnderlyingValue({ price, change, changePct }: {
  price: number; change?: number|null; changePct?: number|null
}) {
  if (change == null || changePct == null) return <>{fmtINR(price)}</>
  const color = change > 0 ? C.up : change < 0 ? C.dn : C.ink4
  const sign  = change > 0 ? '+' : change < 0 ? '−' : ''
  return (
    <span style={{ whiteSpace: 'nowrap' }}>
      {fmtINR(price)}
      <span style={{ marginLeft: 6, fontSize: 11, fontWeight: 500, color }}>
        {sign}{fmtN(Math.abs(change), 0)} ({sign}{fmtN(Math.abs(changePct), 2)}%)
      </span>
    </span>
  )
}

function PCRPill({ pcr, info }: { pcr: number; info?: string }) {
  // Labels describe the positioning data itself (which side has more open
  // interest), not a translated market call — "conventionally read as
  // bullish/bearish" is explained in the info tooltip instead, so the at-a-
  // glance label never reads as a directional signal.
  const label = pcr > 1.2 ? 'Put-heavy' : pcr < 0.8 ? 'Call-heavy' : 'Balanced'
  const color = pcr > 1.2 ? C.up : pcr < 0.8 ? C.dn : 'var(--saffron)'
  const bg    = pcr > 1.2 ? C.upBg : pcr < 0.8 ? C.dnBg : C.goldPl
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 1, padding: '6px 14px', borderRight: `1px solid ${C.bdr}`, flexShrink: 0 }}>
      <span style={{ fontSize: 9, letterSpacing: '0.09em', textTransform: 'uppercase', color: C.ink4, fontFamily: C.sans, fontWeight: 700, display: 'flex', alignItems: 'center' }}>
        PCR{info && <InfoTip text={info} />}
      </span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: C.ink, fontFamily: C.sans, ...numStyle }}>{pcr}</span>
        <span style={{ fontSize: 10, fontWeight: 600, color, background: bg, padding: '1px 6px', borderRadius: 3, fontFamily: C.sans }}>{label}</span>
      </span>
    </div>
  )
}

// ── Main ──────────────────────────────────────────────────────────────────────

// The server always seeds Gold (app/options/page.tsx no longer reads
// searchParams — that's a dynamic API and would force the page off ISR). A
// `?commodity=` deep link (nothing internal links to one; only possible via a
// direct/bookmarked URL) is instead honored here, client-side — reading it in
// a client component doesn't affect server caching the way reading it
// server-side would. Split into its own component (rather than calling
// useSearchParams() directly in OptionChain) because useSearchParams()
// requires a <Suspense> boundary to avoid opting the whole page out of static
// generation — this keeps that requirement local to the one thing that needs
// it, instead of forcing every page that renders OptionChain to add one.
function CommodityFromQuery({ instrument, onCommodity }: { instrument: string; onCommodity: (key: string) => void }) {
  const searchParams = useSearchParams()
  useEffect(() => {
    const requested = searchParams.get('commodity')?.toUpperCase()
    if (requested && requested !== instrument && INSTRUMENTS.some(i => i.key === requested)) {
      onCommodity(requested)
    }
  }, [searchParams, instrument, onCommodity])
  return null
}

// `defaultInstrument` is what the page is about. It matters when the server has no
// chain to seed (initialData is null): without it, /options/gold-mini opened on Gold.
export default function OptionChain({ isPro: serverIsPro, preview = false, initialData = null, defaultInstrument = 'GOLD' }: { isPro: boolean; preview?: boolean; initialData?: OptionsData | null; defaultInstrument?: string }) {
  // ISR-safe Pro check: server always passes isPro=false (preserves revalidate=60 cache
  // for the free, now-unconditional chain data). useIsPro() gives the live Redis-backed
  // truth client-side for the two remaining Pro-gated tabs (IV Skew, Volatility) — not
  // Clerk's cached publicMetadata, which nothing force-refreshes after a purchase.
  const clientIsPro = useIsPro()
  const isPro = serverIsPro || clientIsPro
  const [instrument, setInstrument] = useState(initialData?.instrument ?? defaultInstrument)
  const [expiry, setExpiry]         = useState<string|null>(null)
  const [data, setData]             = useState<OptionsData|null>(initialData)
  const [loading, setLoading]       = useState(false)
  const [error, setError]           = useState<string|null>(null)
  const [errorNextOpenAt, setErrorNextOpenAt] = useState<string|null>(null)
  const [showGreeks, setShowGreeks] = useState(false)
  const [showAAV, setShowAAV]       = useState(false)
  const [mapView, setMapView]       = useState<'oi'|'iv'|'skew'|null>('oi')
  // D-06: strikes with zero liquidity / no-arbitrage violations are tiered
  // JUNK server-side (lib/options.ts) and hidden by default here — a row is
  // hidden only when BOTH sides are JUNK, so a genuinely liquid CE next to a
  // dead PE at the same strike still shows.
  const [showAllStrikes, setShowAllStrikes] = useState(false)
  const [lastRefresh, setLastRefresh] = useState<Date|null>(initialData ? new Date(initialData.lastUpdated) : null)
  const [page, setPage]             = useState<'lower'|'main'|'upper'>('main')
  const tableBodyRef  = useRef<HTMLDivElement>(null)
  const atmRowRef     = useRef<HTMLTableRowElement>(null)
  const isMobile      = useIsMobile()
  // The server already ran the full chain computation once for `initialData`
  // (live Kite quotes + historical fetch + per-strike IV solve + max pain) —
  // skip re-fetching it a second time immediately on mount. Tracked by ref
  // (not state) so it applies to exactly the one poll-effect run that still
  // matches what was seeded; any later run (instrument/expiry changed, or
  // there was no initialData to begin with) fetches immediately as before.
  const seededInstrumentRef = useRef(initialData?.instrument ?? null)
  const seededDataRef       = useRef(initialData)

  const fetchData = useCallback(async (): Promise<OptionsData|null> => {
    setLoading(true); setError(null); setErrorNextOpenAt(null)
    try {
      const params = new URLSearchParams({ instrument })
      if (expiry) params.set('expiry', expiry)
      const res = await fetch(`/api/options?${params}`)
      if (!res.ok) {
        const body = await res.json() as { error: string; nextOpenAt?: string | null }
        setErrorNextOpenAt(body.nextOpenAt ?? null)
        throw new Error(body.error)
      }
      const json: OptionsData = await res.json()
      setData(json)
      setLastRefresh(new Date())
      return json
    } catch (e) { setError((e as Error).message); return null }
    finally { setLoading(false) }
  }, [instrument, expiry])

  // Poll every 3 min while MCX is open; back off to 20 min once it's closed —
  // no point re-triggering the full fetch overnight/Sundays when nothing moves.
  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    async function scheduleNext() {
      let result: OptionsData | null
      if (seededInstrumentRef.current === instrument && expiry === null) {
        seededInstrumentRef.current = null // one-shot: only the still-fresh seeded run skips
        result = seededDataRef.current
      } else {
        result = await fetchData()
      }
      if (cancelled) return
      const delay = result?.marketOpen === false ? 20 * 60 * 1000 : 3 * 60 * 1000
      timer = setTimeout(scheduleNext, delay)
    }

    scheduleNext()
    return () => { cancelled = true; if (timer) clearTimeout(timer) }
    // fetchData already changes whenever instrument/expiry do (its own deps) —
    // listed explicitly too since scheduleNext reads them directly for the
    // seeded-run check above.
  }, [fetchData, instrument, expiry])
  useEffect(() => { setExpiry(null); setPage('main') }, [instrument])
  useEffect(() => { setPage('main') }, [expiry])

  // Scroll ATM row to centre of the table container after data loads
  useEffect(() => {
    if (preview || !data || !atmRowRef.current || !tableBodyRef.current) return
    const container = tableBodyRef.current
    const row = atmRowRef.current
    const offset = row.offsetTop - container.clientHeight / 2 + row.clientHeight / 2
    container.scrollTo({ top: offset, behavior: 'smooth' })
  }, [data, page, preview])

  // Full chain — all strikes/expiries, Max Pain, PCR, iVIX, AAV, Greeks
  // columns and the OI Map — is free for everyone. Only the IV Skew and
  // Volatility (in-chain IV-history) tabs below stay Pro-gated, each with a
  // real blurred preview rather than being hidden outright.

  // ── Pagination: ±10% of futures price ────────────────────────────────────
  const lo = data ? data.futurePrice * 0.90 : 0
  const hi = data ? data.futurePrice * 1.10 : Infinity
  const lowerPage = data?.chain.filter(r => r.strike < lo)  ?? []
  const mainPage  = data?.chain.filter(r => r.strike >= lo && r.strike <= hi) ?? []
  const upperPage = data?.chain.filter(r => r.strike > hi)  ?? []
  let visibleChain = page === 'lower' ? lowerPage : page === 'upper' ? upperPage : mainPage

  // Preview mode: collapse to the 5 strikes nearest ATM, no pagination
  if (preview) {
    const atmIdx = mainPage.findIndex(r => r.isATM)
    const centre = atmIdx >= 0 ? atmIdx : Math.floor(mainPage.length / 2)
    const start  = Math.max(0, Math.min(centre - 2, mainPage.length - 5))
    visibleChain = mainPage.slice(start, start + 5)
  }

  const junkHiddenCount = visibleChain.filter(r => r.CE.tier === 'JUNK' && r.PE.tier === 'JUNK').length
  if (!showAllStrikes) {
    visibleChain = visibleChain.filter(r => !(r.CE.tier === 'JUNK' && r.PE.tier === 'JUNK'))
  }

  const maxCEOI = visibleChain.length ? Math.max(...visibleChain.map(r => r.CE.oi), 1) : 1
  const maxPEOI = visibleChain.length ? Math.max(...visibleChain.map(r => r.PE.oi), 1) : 1
  const vpColor = data?.volPremium == null ? C.ink3 : data.volPremium > 2 ? 'var(--saffron)' : data.volPremium < -2 ? C.up : C.ink3
  const vpStr   = data?.volPremium != null ? (data.volPremium > 0 ? '+' : '') + data.volPremium : '·'

  // Default columns: OI | Chng OI | Vol | Bid/Ask | LTP | Chng | IV%  (7 per side)
  // Greeks adds: Delta | Gamma | Theta | Vega                       (4 more per side)
  const ceCols = showGreeks ? 11 : 7
  const peCols = showGreeks ? 11 : 7

  // Summary sentence, read from this component's own live `data` state (not
  // a server-rendered snapshot) — it used to be rendered by the page above
  // this component from its own static initialData prop, which meant it
  // never changed after switching the expiry or instrument below, even
  // though the chain itself did (confirmed live: switching Gold's expiry
  // updated the chain/PCR/iVIX but left this sentence on the old expiry).
  const summaryLabel = INSTRUMENTS.find(i => i.key === instrument)?.label ?? instrument
  const summaryDte  = data ? daysToExpiry(data.expiry) : null
  const summaryMove = data?.ivix != null && summaryDte != null
    ? expectedMoveToExpiry(data.futurePrice, data.ivix, summaryDte) : null

  return (
    <div style={{ background: C.surf, borderRadius: 8, border: `1px solid ${C.bdr}`, overflow: 'hidden', fontFamily: C.sans, boxShadow: '0 1px 4px rgba(0,0,0,0.06)' }}>
      <Suspense fallback={null}>
        <CommodityFromQuery instrument={instrument} onCommodity={setInstrument} />
      </Suspense>

      {!preview && data && (
        <p style={{ fontSize: 13, color: C.ink3, margin: 0, padding: '10px 14px', borderBottom: `1px solid ${C.bdr}`, lineHeight: 1.7 }}>
          As of {formatAsOfIST(data.lastUpdated)}, MCX {summaryLabel} Max Pain sits at ₹{data.maxPain.toLocaleString('en-IN')} for the {data.expiry} expiry, with a Put-Call Ratio of {data.pcr}
          {data.ivix != null ? ` and implied volatility (iVIX) of ${data.ivix.toFixed(1)}%` : ''}
          {summaryMove != null ? ` — the market is pricing roughly a ±₹${Math.round(summaryMove).toLocaleString('en-IN')} move by expiry (1 standard deviation, ${summaryDte}d away)` : ''}. See the <Link href="/learn/mcx-margin-calculator" style={{ color: C.gold }}>margin requirements</Link> and <Link href="/learn/mcx-rollover" style={{ color: C.gold }}>rollover mechanics</Link> for the underlying futures contract.
        </p>
      )}

      {/* ── Controls ── */}
      <div style={{ padding: '10px 14px', borderBottom: `1px solid ${C.bdr}`, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', background: C.surf2 }}>
        <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
          {INSTRUMENTS.map(({ key, label }) => (
            <button key={key} onClick={() => setInstrument(key)} style={{
              padding: isMobile ? '14px 16px' : '5px 12px', fontSize: 12, fontWeight: 500, borderRadius: 5, cursor: 'pointer', fontFamily: C.sans,
              border: instrument === key ? `1px solid ${C.gold}` : `1px solid ${C.bdr}`,
              background: instrument === key ? C.gold : 'transparent',
              color: instrument === key ? '#fff' : C.ink3,
            }}>{label}</button>
          ))}
        </div>
        {data?.expiries && (
          <select value={expiry || data.expiry} onChange={e => setExpiry(e.target.value)}
            style={{ background: C.surf, color: C.ink2, border: `1px solid ${C.bdr}`, borderRadius: 5, padding: isMobile ? '13px 10px' : '5px 8px', fontSize: 12, fontFamily: C.sans }}>
            {data.expiries.map(e => <option key={e} value={e}>{e}</option>)}
          </select>
        )}
        {!preview && !isMobile && (
          // Column add-on toggle — deliberately styled unlike the OI Map/ATM IV pair
          // below (dashed border, +/− prefix, no arrow) since it's an independent
          // "add columns to this table" switch, not a mutually-exclusive view.
          <button
            onClick={() => setShowGreeks(g => !g)}
            aria-pressed={showGreeks}
            style={{
              padding: '5px 12px', fontSize: 12, borderRadius: 5, cursor: 'pointer', fontFamily: C.sans,
              border: `1px dashed ${showGreeks ? C.gold : C.bdr}`, background: showGreeks ? C.goldPl : 'transparent',
              color: showGreeks ? C.gold : C.ink3,
            }}
          >
            {showGreeks ? '− Greeks columns' : '+ Greeks columns'}
          </button>
        )}
        {!preview && junkHiddenCount > 0 && (
          <button
            onClick={() => setShowAllStrikes(v => !v)}
            aria-pressed={showAllStrikes}
            title="Strikes with zero liquidity or a price outside no-arbitrage bounds are hidden by default"
            style={{
              padding: isMobile ? '13px 12px' : '5px 12px', fontSize: 12, borderRadius: 5, cursor: 'pointer', fontFamily: C.sans,
              border: `1px dashed ${showAllStrikes ? C.gold : C.bdr}`, background: showAllStrikes ? C.goldPl : 'transparent',
              color: showAllStrikes ? C.gold : C.ink3,
            }}
          >
            {showAllStrikes ? `Hide ${junkHiddenCount} illiquid strikes` : `Show ${junkHiddenCount} hidden strikes`}
          </button>
        )}
        {/* OI Map / Volatility — a real segmented control: one border around both,
            a shared divider, no gap between them — since only one can be active. */}
        <div style={{ display: 'flex', border: `1px solid ${C.bdr}`, borderRadius: 5, overflow: 'hidden' }} role="tablist" aria-label="Chart view">
          <button
            onClick={() => setMapView(v => v === 'oi' ? null : 'oi')}
            role="tab"
            aria-selected={mapView === 'oi'}
            style={{
              padding: isMobile ? '14px 16px' : '5px 12px', fontSize: 12, cursor: 'pointer', fontFamily: C.sans,
              border: 'none', borderRight: `1px solid ${C.bdr}`,
              background: mapView === 'oi' ? C.goldPl : 'transparent',
              color: mapView === 'oi' ? C.gold : C.ink3,
            }}
          >
            OI Map
          </button>
          <button
            onClick={() => setMapView(v => v === 'iv' ? null : 'iv')}
            role="tab"
            aria-selected={mapView === 'iv'}
            style={{
              padding: isMobile ? '14px 16px' : '5px 12px', fontSize: 12, cursor: 'pointer', fontFamily: C.sans,
              border: 'none',
              background: mapView === 'iv' ? C.goldPl : 'transparent',
              color: mapView === 'iv' ? C.gold : C.ink3,
            }}
          >
            Volatility {!isPro && '🔒'}
          </button>
          <button
            onClick={() => setMapView(v => v === 'skew' ? null : 'skew')}
            role="tab"
            aria-selected={mapView === 'skew'}
            style={{
              padding: isMobile ? '14px 16px' : '5px 12px', fontSize: 12, cursor: 'pointer', fontFamily: C.sans,
              border: 'none',
              background: mapView === 'skew' ? C.goldPl : 'transparent',
              color: mapView === 'skew' ? C.gold : C.ink3,
            }}
          >
            IV Skew {!isPro && '🔒'}
          </button>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 10 }}>
          {loading && data && (
            <span
              role="status"
              aria-label="Refreshing"
              className="bb-spinner"
              style={{ width: 10, height: 10, borderRadius: '50%', border: `2px solid ${C.bdr}`, borderTopColor: C.gold, display: 'inline-block' }}
            />
          )}
          {lastRefresh && <span style={{ fontSize: 11, color: C.ink4, ...numStyle }}>{lastRefresh.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })} IST</span>}
          <button onClick={fetchData} disabled={loading} style={{ background: 'none', border: `1px solid ${C.bdr}`, borderRadius: 4, color: C.ink3, fontSize: 11, cursor: 'pointer', padding: isMobile ? '15px 14px' : '3px 8px', fontFamily: C.sans }}>
            {loading ? 'Loading…' : '↻ Refresh'}
          </button>
        </div>
      </div>

      {!preview && showAllStrikes && junkHiddenCount > 0 && (
        <div style={{
          padding: '8px 14px', fontSize: 12, fontFamily: C.sans, color: '#8A5A00',
          background: '#FFF6E0', borderBottom: `1px solid ${C.bdr}`,
        }}>
          Showing {junkHiddenCount} strike{junkHiddenCount === 1 ? '' : 's'} with no live market — zero traded volume/open interest, or a quoted price outside the no-arbitrage bound for this strike. IV and Greeks are not computed for these; treat any shown price as indicative, not tradeable.
        </div>
      )}

      {/* ── Analytics strip ── */}
      {/* Reverted the Part 12 §12.8 sticky treatment: position:sticky here
          introduced a real, confirmed rendering bug — the strip rendered
          ~52px lower than its natural static position even while not
          actively "stuck" (reproduced live: switching a tab that changes
          the content below it left the strip mispositioned, overlapping
          IVHistoryChart's ATM IV text). Not worth the regression risk on a
          live options page for a nice-to-have; back to normal static flow. */}
      {data && (
        <div style={{
          borderBottom: `1px solid ${C.bdr}`, display: 'flex', overflowX: 'auto', background: C.surf, scrollbarWidth: 'none',
        }}>
          <Pill label="Underlying" value={<UnderlyingValue price={data.futurePrice} change={data.futureChange} changePct={data.futureChangePct} />}
            info="The current MCX futures price for the nearest expiry — used as the reference price for ATM and the Greeks. The change shown is versus the previous session's close." />
          <Pill label="Max Pain"   value={fmtINR(data.maxPain)}    color={C.gold}
            info="Where the options market may be pulling price toward by expiry." />
          <PCRPill pcr={data.pcr}
            info="Put-Call Ratio — how options positioning is leaning across puts and calls." />
          {data.ivix    != null && <Pill label="iVIX"       value={data.ivix}       color="#6941c6"
            info={(() => {
              const base = "Implied volatility index — the market's expected annualized volatility, derived from at-the-money option prices."
              const dte  = daysToExpiry(data.expiry)
              const move = expectedMoveToExpiry(data.futurePrice, data.ivix, dte)
              return move != null
                ? `${base} At today's iVIX, the market is pricing roughly a ±${fmtINR(move)} move by the ${data.expiry} expiry (${dte}d away), 1 standard deviation.`
                : base
            })()} />}
          {data.aav['20d'] != null && <Pill label="AAV 20d" value={data.aav['20d']} color="#0369a1" onClick={() => setShowAAV(v => !v)} expand={showAAV}
            info="Annualized Actual Volatility — BhaavBrief's estimate of how much this commodity has actually moved recently. It can differ by a few points from the exchange's own published figure." />}
          {data.volPremium != null && <Pill label="Vol Premium" value={vpStr}        color={vpColor}
            info="Whether options are pricing in more movement than has actually occurred recently." />}
          <div style={{ marginLeft: 'auto', padding: '6px 14px', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 1 }}>
            <span style={{ fontSize: 9, letterSpacing: '0.09em', textTransform: 'uppercase', color: C.ink4, fontFamily: C.sans, fontWeight: 700 }}>Status</span>
            <span style={{ fontSize: 12, fontWeight: 600, color: data.stale ? C.gold : data.feedStale ? C.gold : data.marketOpen ? C.up : C.ink4, ...numStyle }}>
              ● {data.stale ? 'Stale' : data.feedStale ? 'Delayed' : data.marketOpen ? 'Live' : 'Closed'}
            </span>
          </div>
        </div>
      )}
      {data?.stale && (
        <div style={{ padding: '8px 14px', background: 'rgba(181, 134, 42, 0.08)', border: `1px solid ${C.gold}`, borderRadius: 4, marginBottom: 12, fontSize: 12, color: C.gold, fontFamily: C.sans }}>
          ⚠ Showing the last known chain, as of {formatIST(data.lastUpdated)}.
          {data.nextOpenAt && ` Market reopens in ${formatRemaining(new Date(data.nextOpenAt).getTime() - Date.now())}.`}
        </div>
      )}
      {!data?.stale && data?.feedStale && (
        <div style={{ padding: '8px 14px', background: 'rgba(181, 134, 42, 0.08)', border: `1px solid ${C.gold}`, borderRadius: 4, marginBottom: 12, fontSize: 12, color: C.gold, fontFamily: C.sans }}>
          ⚠ The underlying price feed hasn&apos;t updated in a while — prices shown may lag the real market.
        </div>
      )}

      {/* ── AAV breakdown ── */}
      {data && showAAV && (
        <div style={{ padding: '7px 14px', borderBottom: `1px solid ${C.bdr}`, display: 'flex', flexWrap: 'wrap', gap: '4px 24px', alignItems: 'center', background: C.surf2 }}>
          <span style={{ fontSize: 10, color: C.ink4, fontFamily: C.sans, letterSpacing: '0.06em', textTransform: 'uppercase', fontWeight: 500 }}>Annualized Actual Volatility (estimate)</span>
          {/* 60d is intentionally not shown: the candle window feeding it is too short to fill it, and an
              estimate we can't reconcile with the exchange's figure shouldn't be added as a new number. */}
          {(['5d','10d','20d','40d'] as const).map(w => (
            <span key={w} style={{ fontSize: 12, ...numStyle }}>
              <span style={{ color: C.ink4, fontSize: 10 }}>{w} </span>
              <span style={{ color: w === '20d' ? '#0369a1' : C.ink2, fontWeight: 600 }}>{data.aav[w] ?? '·'}</span>
            </span>
          ))}
        </div>
      )}

      {error && (
        <div style={{ padding: '10px 14px', color: C.dn, fontSize: 12, fontFamily: C.sans }}>
          {error}
          {errorNextOpenAt && ` Market reopens in ${formatRemaining(new Date(errorNextOpenAt).getTime() - Date.now())}.`}
        </div>
      )}

      {/* ── OI concentration map / IV skew chart ── */}
      {data?.chain && mapView === 'oi' && <OIConcentrationChart chain={mainPage} />}
      {data?.chain && mapView === 'iv' && (
        isPro ? (
          <IVHistoryChart chain={mainPage} instrument={instrument} />
        ) : (
          <div style={{ padding: '16px 14px', borderBottom: `1px solid ${C.bdr}` }}>
            <ProBlurGate isPro={false} label="Volatility — today's ATM IV, regime and 10-day trend" timestamp="Live">
              <IVHistoryChart chain={mainPage} instrument={instrument} />
            </ProBlurGate>
          </div>
        )
      )}
      {data?.chain && mapView === 'skew' && <IVSkewChart chain={data.chain} isPro={isPro} />}

      {/* ── ITM note ── */}
      {data?.chain && (
        <div style={{ padding: '4px 14px', borderBottom: `1px solid ${C.bdr}`, display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: C.ink4, fontFamily: C.sans, background: C.surf2 }}>
          <span style={{ display: 'inline-block', width: 10, height: 10, background: ITM_BG, border: `1px solid ${C.gold}`, borderRadius: 2, opacity: 0.7 }} />
          Highlighted rows are in-the-money · ATM = nearest to futures price · MAX PAIN = strike where aggregate option-holder payout is minimized at expiry (writer losses minimized, excluding premiums paid/received)
        </div>
      )}

      {/* ── Table ── */}
      {/* Loading skeleton */}
      {loading && !data && (
        <div role="status" aria-label="Loading option chain" style={{ padding: '32px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              {Array.from({ length: 13 }).map((_, j) => (
                <div
                  key={j}
                  className="bb-skeleton-bar"
                  style={{ flex: j === 6 ? '0 0 90px' : 1, height: 20, background: C.surf3, borderRadius: 3, animationDelay: `${i * 80}ms` }}
                />
              ))}
            </div>
          ))}
        </div>
      )}

      {data?.chain && (
        <div ref={tableBodyRef} style={{ overflowX: 'auto', overflowY: 'auto', maxHeight: preview ? 'none' : '72vh' }}>
          {/* Prev page nav */}
          {!preview && lowerPage.length > 0 && (
            <button
              onClick={() => setPage(p => p === 'lower' ? 'main' : 'lower')}
              style={{
                display: 'block', width: '100%', padding: '8px 14px', textAlign: 'center',
                background: page === 'lower' ? C.surf3 : C.surf2,
                border: 'none', borderBottom: `1px solid ${C.bdr}`,
                color: page === 'lower' ? C.ink2 : C.ink3, fontFamily: C.sans,
                fontSize: 12, cursor: 'pointer', fontWeight: 500,
              }}>
              {page === 'lower'
                ? `↑ Back to ATM zone (±10%)`
                : `↑ ${lowerPage.length} lower strikes below ${fmtINR(lo)} — Deep ITM Calls / Far OTM Puts`}
            </button>
          )}

          {isMobile && (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, fontFamily: C.sans }}>
              <thead style={{ position: 'sticky', top: 0, zIndex: 10 }}>
                <tr>
                  <th style={{ ...PAD, textAlign: 'right', fontSize: 10, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: C.ink, background: C.surf, borderBottom: `1px solid ${C.bdr}` }}>CE LTP</th>
                  <th style={{ ...PAD, textAlign: 'center', fontSize: 10, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: C.ink3, background: C.surf2, borderBottom: `1px solid ${C.bdr}` }}>Strike</th>
                  <th style={{ ...PAD, textAlign: 'left', fontSize: 10, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: C.ink, background: C.surf, borderBottom: `1px solid ${C.bdr}` }}>PE LTP</th>
                </tr>
              </thead>
              <tbody>
                {visibleChain.map(row => {
                  const { isATM, isITM_CE, isITM_PE } = row
                  const isMP  = row.strike === data.maxPain
                  const ceBg  = isITM_CE ? ITM_BG : 'transparent'
                  const peBg  = isITM_PE ? ITM_BG : 'transparent'
                  const sBg   = isATM ? C.goldPl : isMP ? '#f5f3ff' : (isITM_CE || isITM_PE) ? ITM_BG : 'transparent'
                  const sCol  = isATM ? C.gold : isMP ? '#6941c6' : C.ink
                  const atmBT = isATM ? `2px solid ${C.gold}` : undefined
                  const ceChngColor = row.CE.absChng > 0 ? C.up : row.CE.absChng < 0 ? C.dn : C.ink4
                  const peChngColor = row.PE.absChng > 0 ? C.up : row.PE.absChng < 0 ? C.dn : C.ink4

                  return (
                    <tr key={row.strike} ref={isATM ? atmRowRef : undefined} style={{ borderBottom: `1px solid ${C.bdr}`, borderTop: atmBT }}>
                      <td style={{ padding: '10px 8px', textAlign: 'right', background: ceBg }}>
                        <div style={{ ...numStyle, fontSize: 15, fontWeight: 600, color: row.CE.ltp ? C.ink : C.ink4 }}>{row.CE.ltp ? fmtN(row.CE.ltp) : '·'}</div>
                        <div style={{ ...numStyle, fontSize: 11, color: ceChngColor }}>{fmtChng(row.CE.absChng)}</div>
                        <div style={{ ...numStyle, fontSize: 9, color: C.ink4, marginTop: 1 }}>{fmtBidAsk(row.CE.bid, row.CE.ask)}</div>
                      </td>
                      <td style={{ padding: '10px 8px', textAlign: 'center', background: sBg, borderLeft: `1px solid ${C.bdr2}`, borderRight: `1px solid ${C.bdr2}` }}>
                        <span style={{ ...numStyle, fontSize: 14, fontWeight: 700, color: sCol }}>{Number(row.strike).toLocaleString('en-IN')}</span>
                        {isATM && <div style={{ fontSize: 9, fontFamily: C.sans, fontWeight: 600, color: C.gold, letterSpacing: '0.06em', marginTop: 2 }}>ATM</div>}
                        {isMP && !isATM && <div style={{ fontSize: 9, fontFamily: C.sans, fontWeight: 600, color: '#6941c6', letterSpacing: '0.06em', marginTop: 2 }}>MAX PAIN</div>}
                      </td>
                      <td style={{ padding: '10px 8px', textAlign: 'left', background: peBg }}>
                        <div style={{ ...numStyle, fontSize: 15, fontWeight: 600, color: row.PE.ltp ? C.ink : C.ink4 }}>{row.PE.ltp ? fmtN(row.PE.ltp) : '·'}</div>
                        <div style={{ ...numStyle, fontSize: 11, color: peChngColor }}>{fmtChng(row.PE.absChng)}</div>
                        <div style={{ ...numStyle, fontSize: 9, color: C.ink4, marginTop: 1 }}>{fmtBidAsk(row.PE.bid, row.PE.ask)}</div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}

          {!isMobile && (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, fontFamily: C.sans }}>
            <thead style={{ position: 'sticky', top: 0, zIndex: 10 }}>
              {/* Section headers */}
              <tr>
                <th colSpan={ceCols} style={{ ...PAD, textAlign: 'center', fontSize: 11, fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase', color: C.ink, background: C.surf, borderBottom: `1px solid ${C.bdr}`, borderRight: `2px solid ${C.bdr2}` }}>Calls (CE)</th>
                <th style={{ ...PAD, textAlign: 'center', fontSize: 11, fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', color: C.ink3, background: C.surf2, borderBottom: `1px solid ${C.bdr}` }}>Strike</th>
                <th colSpan={peCols} style={{ ...PAD, textAlign: 'center', fontSize: 11, fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase', color: C.ink, background: C.surf, borderBottom: `1px solid ${C.bdr}`, borderLeft: `2px solid ${C.bdr2}` }}>Puts (PE)</th>
              </tr>
              {/* Column names */}
              <tr>
                {/* CE columns */}
                <TH align="right">OI</TH>
                <TH align="right">Chng OI</TH>
                <TH align="right">Vol</TH>
                <TH align="right">Bid/Ask</TH>
                <TH align="right">LTP</TH>
                <TH align="right">Chng</TH>
                <TH align="right" extra={{ borderRight: `2px solid ${C.bdr2}` }}>IV%</TH>
                {showGreeks && <>
                  <TH align="right">Delta</TH>
                  <TH align="right">Gamma</TH>
                  <TH align="right">Theta</TH>
                  <TH align="right" extra={{ borderRight: `2px solid ${C.bdr2}` }}>Vega</TH>
                </>}
                {/* Strike */}
                <TH align="center" extra={{ color: C.ink2, fontWeight: 600, minWidth: 90 }}>Price</TH>
                {/* PE columns */}
                {showGreeks && <>
                  <TH align="left" extra={{ borderLeft: `2px solid ${C.bdr2}` }}>Delta</TH>
                  <TH align="left">Gamma</TH>
                  <TH align="left">Theta</TH>
                  <TH align="left">Vega</TH>
                </>}
                <TH align="left" extra={{ borderLeft: `2px solid ${C.bdr2}` }}>IV%</TH>
                <TH align="left">Chng</TH>
                <TH align="left">LTP</TH>
                <TH align="left">Bid/Ask</TH>
                <TH align="left">Vol</TH>
                <TH align="left">Chng OI</TH>
                <TH align="left">OI</TH>
              </tr>
            </thead>
            <tbody>
              {visibleChain.map(row => {
                const { isATM, isITM_CE, isITM_PE } = row
                const isMP  = row.strike === data.maxPain
                const ceBg  = isITM_CE ? ITM_BG : 'transparent'
                const peBg  = isITM_PE ? ITM_BG : 'transparent'
                const sBg   = isATM ? C.goldPl : isMP ? '#f5f3ff' : (isITM_CE || isITM_PE) ? ITM_BG : 'transparent'
                const sCol  = isATM ? C.gold : isMP ? '#6941c6' : C.ink
                const atmBT = isATM ? `2px solid ${C.gold}` : undefined

                const ceChngColor = row.CE.absChng > 0 ? C.up : row.CE.absChng < 0 ? C.dn : C.ink4
                const peChngColor = row.PE.absChng > 0 ? C.up : row.PE.absChng < 0 ? C.dn : C.ink4
                const ceOIColor   = row.CE.oiChange > 0 ? C.up : row.CE.oiChange < 0 ? C.dn : C.ink4
                const peOIColor   = row.PE.oiChange > 0 ? C.up : row.PE.oiChange < 0 ? C.dn : C.ink4

                return (
                  <tr key={row.strike} ref={isATM ? atmRowRef : undefined} style={{ borderBottom: `1px solid ${C.bdr}`, borderTop: atmBT }}>
                    {/* ── CE side ── */}
                    {/* OI */}
                    <td style={{ ...PAD, textAlign: 'right', background: ceBg, minWidth: 56 }}>
                      <div style={{ ...numStyle, fontSize: 13, color: C.ink2 }}>{fmtOI(row.CE.oi)}</div>
                      <OIBar oi={row.CE.oi} max={maxCEOI} side="CE" />
                    </td>
                    {/* Chng OI */}
                    <Td align="right" bg={ceBg} color={ceOIColor} small>{fmtOIChng(row.CE.oiChange)}</Td>
                    {/* Vol */}
                    <Td align="right" bg={ceBg} color={C.ink3}>{fmtOI(row.CE.volume)}</Td>
                    {/* Bid/Ask */}
                    <Td align="right" bg={ceBg} color={C.ink3} small>{fmtBidAsk(row.CE.bid, row.CE.ask)}</Td>
                    {/* LTP */}
                    <Td align="right" bg={ceBg} bold color={row.CE.ltp ? C.ink : C.ink4}>{row.CE.ltp ? fmtN(row.CE.ltp) : '·'}</Td>
                    {/* Chng */}
                    <Td align="right" bg={ceBg} color={ceChngColor} small>{fmtChng(row.CE.absChng)}</Td>
                    {/* IV% */}
                    <td style={{ ...PAD, textAlign: 'right', background: ceBg, borderRight: `2px solid ${C.bdr2}`, ...numStyle, fontSize: 12, color: C.ink3 }}>
                      {row.CE.iv != null ? row.CE.iv + '%' : '·'}
                    </td>
                    {/* Greeks */}
                    {showGreeks && (
                      <>
                        <Td align="right" bg={ceBg} color={C.ink3} small>{row.CE.delta != null ? fmtN(row.CE.delta, 3) : '·'}</Td>
                        <Td align="right" bg={ceBg} color={C.ink3} small>{row.CE.gamma != null ? fmtN(row.CE.gamma, 6) : '·'}</Td>
                        <Td align="right" bg={ceBg} color={C.ink3} small>{row.CE.theta != null ? fmtN(row.CE.theta, 3) : '·'}</Td>
                        <td style={{ ...PAD, textAlign: 'right', background: ceBg, borderRight: `2px solid ${C.bdr2}`, ...numStyle, fontSize: 12, color: C.ink3 }}>
                          {row.CE.vega != null ? fmtN(row.CE.vega, 3) : '·'}
                        </td>
                      </>
                    )}

                    {/* ── Strike ── */}
                    <td style={{ ...PAD, textAlign: 'center', background: sBg, borderLeft: `2px solid ${C.bdr2}`, borderRight: `2px solid ${C.bdr2}` }}>
                      <span style={{ ...numStyle, fontSize: 15, fontWeight: 700, color: sCol }}>
                        {Number(row.strike).toLocaleString('en-IN')}
                      </span>
                      {isATM && <div style={{ fontSize: 10, fontFamily: C.sans, fontWeight: 600, color: C.gold, letterSpacing: '0.06em', marginTop: 2 }}>ATM</div>}
                      {isMP && !isATM && <div style={{ fontSize: 10, fontFamily: C.sans, fontWeight: 600, color: '#6941c6', letterSpacing: '0.06em', marginTop: 2 }}>MAX PAIN</div>}
                    </td>

                    {/* ── PE side ── */}
                    {/* Greeks */}
                    {showGreeks && (
                      <>
                        <td style={{ ...PAD, textAlign: 'left', background: peBg, borderLeft: `2px solid ${C.bdr2}`, ...numStyle, fontSize: 12, color: C.ink3 }}>
                          {row.PE.delta != null ? fmtN(row.PE.delta, 3) : '·'}
                        </td>
                        <Td align="left" bg={peBg} color={C.ink3} small>{row.PE.gamma != null ? fmtN(row.PE.gamma, 6) : '·'}</Td>
                        <Td align="left" bg={peBg} color={C.ink3} small>{row.PE.theta != null ? fmtN(row.PE.theta, 3) : '·'}</Td>
                        <Td align="left" bg={peBg} color={C.ink3} small>{row.PE.vega != null ? fmtN(row.PE.vega, 3) : '·'}</Td>
                      </>
                    )}
                    {/* IV% */}
                    <td style={{ ...PAD, textAlign: 'left', background: peBg, borderLeft: `2px solid ${C.bdr2}`, ...numStyle, fontSize: 12, color: C.ink3 }}>
                      {row.PE.iv != null ? row.PE.iv + '%' : '·'}
                    </td>
                    {/* Chng */}
                    <Td align="left" bg={peBg} color={peChngColor} small>{fmtChng(row.PE.absChng)}</Td>
                    {/* LTP */}
                    <Td align="left" bg={peBg} bold color={row.PE.ltp ? C.ink : C.ink4}>{row.PE.ltp ? fmtN(row.PE.ltp) : '·'}</Td>
                    {/* Bid/Ask */}
                    <Td align="left" bg={peBg} color={C.ink3} small>{fmtBidAsk(row.PE.bid, row.PE.ask)}</Td>
                    {/* Vol */}
                    <Td align="left" bg={peBg} color={C.ink3}>{fmtOI(row.PE.volume)}</Td>
                    {/* Chng OI */}
                    <Td align="left" bg={peBg} color={peOIColor} small>{fmtOIChng(row.PE.oiChange)}</Td>
                    {/* OI */}
                    <td style={{ ...PAD, textAlign: 'left', background: peBg, minWidth: 56 }}>
                      <div style={{ ...numStyle, fontSize: 13, color: C.ink2 }}>{fmtOI(row.PE.oi)}</div>
                      <OIBar oi={row.PE.oi} max={maxPEOI} side="PE" />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          )}

          {/* Next page nav */}
          {!preview && upperPage.length > 0 && (
            <button
              onClick={() => setPage(p => p === 'upper' ? 'main' : 'upper')}
              style={{
                display: 'block', width: '100%', padding: '8px 14px', textAlign: 'center',
                background: page === 'upper' ? C.surf3 : C.surf2,
                border: 'none', borderTop: `1px solid ${C.bdr}`,
                color: page === 'upper' ? C.ink2 : C.ink3, fontFamily: C.sans,
                fontSize: 12, cursor: 'pointer', fontWeight: 500,
              }}>
              {page === 'upper'
                ? `↓ Back to ATM zone (±10%)`
                : `↓ ${upperPage.length} higher strikes above ${fmtINR(hi)} — Far OTM Calls / Deep ITM Puts`}
            </button>
          )}
        </div>
      )}

      {/* ── Footer ── */}
      {preview ? (
        <Link href="/options" style={{
          display: 'block', padding: '10px 14px', textAlign: 'center', textDecoration: 'none',
          borderTop: `1px solid ${C.bdr}`, background: C.surf2, color: C.gold,
          fontSize: 12, fontWeight: 600, fontFamily: C.sans,
        }}>
          View full option chain — Greeks, iVIX & Max Pain →
        </Link>
      ) : (
        <div style={{ padding: '7px 14px', borderTop: `1px solid ${C.bdr}`, display: 'flex', justifyContent: 'space-between', fontSize: 10, color: C.ink4, background: C.surf2, fontFamily: C.sans }}>
          <span>Black-76 · {data ? `${(data.riskFreeRate * 100).toFixed(1)}% risk-free rate (as of ${data.riskFreeRateAsOf})` : 'risk-free rate —'} · 30s cache</span>
          <span>Not investment advice</span>
        </div>
      )}
    </div>
  )
}
