import type { Metadata } from 'next'
import Script from 'next/script'
import Link from 'next/link'
import { Suspense } from 'react'
import ProCheckout from './ProCheckout'
import ProPaidPoller from './ProPaidPoller'
import PaymentsPausedNotice from './PaymentsPausedNotice'
import { safeJsonLd } from '@/lib/seo'

export const revalidate = 3600

export const metadata: Metadata = {
  title: 'BhaavBrief Pro — Full MCX Options Analytics',
  description: 'Unlock the full MCX options chain, Greeks, Strategy Builder, volatility and open-interest history, and the MCX vs COMEX/WTI basis dashboard. ₹33/day, ₹333/month, or ₹2,999/year.',
  keywords: [
    'MCX options analytics India subscription',
    'BhaavBrief Pro',
    'MCX options chain full India',
    'MCX Greeks India subscription',
    'MCX options strategy builder India',
  ],
  alternates: { canonical: 'https://bhaavbrief.in/pro' },
}

const SCHEMA = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Service',
      name: 'BhaavBrief Pro',
      description: 'Unlock the full MCX options chain, Greeks, Strategy Builder, volatility and open-interest history, and the MCX vs COMEX/WTI basis dashboard.',
      brand: { '@id': 'https://bhaavbrief.in/#organization' },
      offers: [
        { '@type': 'Offer', name: 'Daily', price: '33', priceCurrency: 'INR', description: 'No commitment — cancel anytime' },
        { '@type': 'Offer', name: 'Monthly', price: '333', priceCurrency: 'INR', description: 'Save ₹657 — ₹11/day' },
        { '@type': 'Offer', name: 'Annual', price: '2999', priceCurrency: 'INR', description: 'Save ₹997 — ₹250/month' },
      ],
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://bhaavbrief.in' },
        { '@type': 'ListItem', position: 2, name: 'BhaavBrief Pro' },
      ],
    },
  ],
}

const FREE_FEATURES = [
  'Daily MCX brief at 9:30 AM IST',
  'Live MCX prices (gold, silver, crude, copper, natgas)',
  'MCX event calendar (EIA, FOMC, RBI MPC, OPEC)',
  'MCX option chain — 11 strikes around the money, every expiry, with Max Pain, PCR and OI map',
  'Educational library (lot sizes, margin, Greeks basics)',
]

const PRO_WORKFLOWS: {
  title: string
  description: string
  chips: string[]
  href: string
}[] = [
  {
    title: 'Full Option Chain',
    description: 'Every strike and expiry, with live Black-76 Greeks (delta, gamma, theta, vega) per strike — the free chain shows the 11 strikes around the money without Greeks.',
    chips: ['All strikes', 'Live Greeks', 'Every expiry'],
    href: '/options',
  },
  {
    title: 'Volatility Analytics',
    // Current IV Rank & Percentile are already free (see /tools) — this
    // card is specifically the deeper, Pro-only layer on top of that.
    description: 'See whether options are priced high or low compared with their own recent history — the deeper layer on top of the free current IV Rank. IV Skew (CE vs PE), full OI-buildup history, and the 65-day IV Rank chart.',
    chips: ['IV Skew CE vs PE', 'OI Buildup History', '65-Day IV Rank'],
    href: '/tools/mcx-iv-rank',
  },
  {
    title: 'Strategy Builder',
    description: '12 pre-built multi-leg templates — straddle, strangle, bull/bear spreads, covered calls. Payoff at expiry + P&L table, plus a calendar-spread calculator with margin.',
    chips: ['12 templates', 'Payoff chart', 'Greeks per leg'],
    href: '/options/strategy',
  },
  {
    title: 'Basis Dashboard',
    description: 'How far MCX prices sit from COMEX and WTI prices converted to rupees, with import duty shown separately. 30-day chart with ±1σ / ±2σ reference bands.',
    chips: ['30-day spread chart', 'MCX vs COMEX/WTI', '±1σ / ±2σ bands'],
    href: '/basis',
  },
  {
    title: 'The Weekly Catalyst (paused)',
    description: 'Our Saturday note on what could move MCX prices in the week ahead. It is paused while we rebuild how its figures are checked, so it is not part of Pro right now.',
    chips: ['Paused since 29 Dec 2026'],
    href: '/research',
  },
]

export default function ProPage() {
  return (
    <>
      <Script src="https://sdk.cashfree.com/js/v3/cashfree.js" strategy="lazyOnload" />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(SCHEMA) }} />
      <main style={{ maxWidth: 900, margin: '0 auto', padding: '3rem 1rem 5rem', fontFamily: 'var(--font-sans)' }}>

        {/* Hero */}
        <div style={{ textAlign: 'center', marginBottom: '3.5rem' }}>
          <div style={{ fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--gold)', marginBottom: '0.75rem' }}>
            BhaavBrief Pro
          </div>
          <h1 style={{ fontFamily: 'var(--font-serif)', fontSize: 'clamp(2rem, 5vw, 2.75rem)', fontWeight: 700, color: 'var(--ink)', marginBottom: '1rem', lineHeight: 1.15 }}>
            The MCX Options Terminal<br />India Has Been Missing
          </h1>
          <p style={{ fontSize: '1.05rem', color: 'var(--ink-3)', maxWidth: 540, margin: '0 auto', lineHeight: 1.6 }}>
            BhaavBrief Pro is built specifically for MCX — Black-76 pricing, live Greeks, and volatility analytics for Gold, Silver, Crude, Copper, and Natural Gas.
          </p>
        </div>

        <Suspense fallback={null}>
          <ProPaidPoller />
        </Suspense>
        <PaymentsPausedNotice />

        {/* Pricing cards */}
        <div className="pro-pricing-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.85rem', marginBottom: '4rem' }}>
          <PricingCard
            plan="daily"
            label="Daily"
            price="₹33"
            sub="/day"
            note="No commitment — cancel anytime"
            cta="Start Daily"
          />
          <PricingCard
            plan="monthly"
            label="Monthly"
            price="₹333"
            sub="/month"
            note="Save ₹657 — ₹11/day"
            cta="Start Monthly"
          />
          <PricingCard
            plan="yearly"
            label="Annual"
            price="₹2,999"
            sub="/year"
            note="Save ₹997 — ₹250/month"
            highlight
            cta="Start Annual"
          />
        </div>

        {/* Pro workflows */}
        <div style={{ marginBottom: '4rem' }}>
          <h2 style={{ fontFamily: 'var(--font-serif)', fontSize: '1.5rem', fontWeight: 700, color: 'var(--ink)', marginBottom: '0.5rem' }}>
            What Pro Unlocks
          </h2>
          <p style={{ color: 'var(--ink-3)', fontSize: '0.9rem', marginBottom: '1.75rem' }}>
            Four tools for MCX options traders. The weekly note is paused.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '1.25rem' }}>
            {PRO_WORKFLOWS.map(w => (
              <Link key={w.href} href={w.href} style={{ textDecoration: 'none', color: 'inherit' }}>
                <div style={{
                  border: '1px solid var(--border)',
                  borderRadius: 10,
                  padding: '1.5rem',
                  background: 'var(--surface-2)',
                  transition: 'border-color 0.15s',
                }} className="pro-workflow-card">
                  <div style={{ fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--gold)', marginBottom: '0.5rem' }}>
                    Pro
                  </div>
                  <div style={{ fontFamily: 'var(--font-serif)', fontSize: '1.15rem', fontWeight: 700, color: 'var(--ink)', marginBottom: '0.5rem' }}>
                    {w.title}
                  </div>
                  <p style={{ fontSize: '0.85rem', color: 'var(--ink-3)', lineHeight: 1.55, marginBottom: '1rem' }}>
                    {w.description}
                  </p>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                    {w.chips.map(c => (
                      <span key={c} style={{ fontSize: '0.7rem', background: 'var(--gold-pale)', color: 'var(--gold-dark)', padding: '2px 9px', borderRadius: 20, fontWeight: 600 }}>
                        {c}
                      </span>
                    ))}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </div>

        {/* Free tier */}
        <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: '2rem', background: 'var(--surface-3)' }}>
          <h2 style={{ fontSize: '1rem', fontWeight: 600, color: 'var(--up)', marginBottom: '1rem' }}>
            Free forever — no card needed
          </h2>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '0.5rem' }}>
            {FREE_FEATURES.map(f => (
              <li key={f} style={{ display: 'flex', gap: '0.6rem', fontSize: '0.87rem', color: 'var(--ink-2)' }}>
                <span style={{ color: 'var(--up)', flexShrink: 0, marginTop: 1 }}>✓</span>
                {f}
              </li>
            ))}
          </ul>
        </div>
      </main>

      <style>{`
        .pro-workflow-card:hover { border-color: var(--gold) !important; }
        @media (max-width: 640px) {
          .pro-pricing-grid { grid-template-columns: 1fr !important; }
        }
      `}</style>
    </>
  )
}

function PricingCard({
  plan, label, price, sub, note, highlight, cta,
}: {
  plan: 'daily' | 'monthly' | 'yearly'
  label: string
  price: string
  sub: string
  note?: string
  highlight?: boolean
  cta: string
}) {
  return (
    <div style={{
      border: highlight ? '2px solid var(--ink)' : '1px solid var(--border)',
      borderRadius: 8,
      padding: '1.1rem',
      position: 'relative',
      background: highlight ? 'var(--surface-3)' : 'var(--surface)',
      fontFamily: 'var(--font-sans)',
    }}>
      {highlight && (
        <span style={{
          position: 'absolute', top: -10, left: '50%', transform: 'translateX(-50%)',
          background: 'var(--ink)', color: '#fff', fontSize: '0.62rem', padding: '2px 10px', borderRadius: 20, fontWeight: 600, letterSpacing: '0.05em',
        }}>
          Best value
        </span>
      )}
      <div style={{ fontSize: '0.65rem', fontWeight: 700, color: 'var(--ink-3)', marginBottom: '0.35rem', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
        {label}
      </div>
      <div style={{ fontFamily: 'var(--font-sans)', fontVariantNumeric: 'tabular-nums', fontSize: '1.25rem', fontWeight: 700, color: 'var(--ink)', marginBottom: '0.2rem' }}>
        {price}<span style={{ fontFamily: 'var(--font-sans)', fontSize: '0.7rem', fontWeight: 400, color: 'var(--ink-3)' }}>{sub}</span>
      </div>
      {note && <div style={{ fontSize: '0.7rem', color: 'var(--up)', marginBottom: '0.7rem', fontWeight: 500 }}>{note}</div>}
      <Suspense fallback={
        <button
          disabled
          style={{
            width: '100%', marginTop: '0.6rem', padding: '0.55rem',
            background: '#6b7280', color: '#fff', border: 'none', borderRadius: 6,
            fontSize: '0.8rem', fontWeight: 600,
          }}
        >
          {cta}
        </button>
      }>
        <ProCheckout plan={plan} cta={cta} />
      </Suspense>
    </div>
  )
}
