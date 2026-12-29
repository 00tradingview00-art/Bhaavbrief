import type { Metadata } from 'next'
import Link from 'next/link'
import Card from '@/components/ui/Card'
import { safeJsonLd } from '@/lib/seo'
import ProToolsBanner from './ProToolsBanner'

export const revalidate = 3600

export const metadata: Metadata = {
  title: 'MCX Analytics Tools — BhaavBrief',
  description: 'Free and Pro MCX analytics tools: IV Rank, Put-Call Ratio, Open Interest, Greeks, Max Pain, P&L Calculator, Bhavcopy, and Commodity Basis. Updated live.',
  keywords: [
    'MCX analytics tools India', 'MCX options tools free India',
    'MCX IV rank tool', 'MCX put call ratio calculator',
    'MCX open interest tool India', 'MCX options greeks calculator',
    'MCX max pain calculator India', 'MCX P&L calculator',
  ],
  alternates: { canonical: 'https://bhaavbrief.in/tools' },
}

const PRO_TOOLS = [
  {
    href: '/tools/mcx-iv-rank',
    label: 'Volatility Analytics',
    // IV Rank & Percentile are already free (see FREE_TOOLS below) — this
    // card used to list them here too, implying they were Pro-exclusive.
    // Only IV Skew and the 65-day IV Rank / full OI-buildup history are
    // actually gated.
    desc: 'IV Skew (CE vs PE) and full OI-buildup-by-strike history, plus the 65-day IV Rank chart — the deeper layer on top of the free current IV Rank.',
  },
  {
    href: '/options/strategy',
    label: 'Strategy Builder',
    desc: '12 pre-built multi-leg templates — straddle, strangle, bull/bear spreads, covered calls. Payoff at expiry + P&L table, plus calendar spreads across contract months.',
  },
  {
    href: '/basis',
    label: 'Basis Dashboard',
    desc: 'How far MCX prices sit from COMEX and WTI prices converted to rupees, with import duty shown separately. 30-day chart with ±1σ / ±2σ reference bands.',
  },
  {
    href: '/research',
    label: 'Pro Research',
    desc: 'Longer reads on economic and policy events that matter for MCX. The Weekly Catalyst is paused.',
  },
]

const FREE_TOOLS = [
  {
    href: '/options',
    label: 'Option Chain',
    desc: 'Full MCX strike ladder — all strikes & expiries, live Greeks, Max Pain, PCR, and the OI Map. Free for everyone.',
  },
  {
    href: '/tools/mcx-iv-rank',
    label: 'IV Rank & Percentile',
    desc: 'Is MCX options cheap or expensive today? IV Rank + IV Percentile for Gold, Silver, Crude, Copper, Natural Gas.',
  },
  {
    href: '/tools/mcx-pcr',
    label: 'Put-Call Ratio (PCR)',
    desc: 'Live PCR and IVIX for all MCX instruments — see how options positioning is leaning.',
  },
  {
    href: '/tools/mcx-open-interest',
    label: 'Open Interest Analysis',
    desc: 'Top-5 OI strikes by Call and Put for each instrument. High OI = strong support/resistance.',
  },
  {
    href: '/tools/mcx-greeks',
    label: 'Options Greeks',
    desc: 'Black-76 delta, gamma, theta, and vega for the 11 strikes around the money, for every MCX option chain.',
  },
  {
    href: '/tools/mcx-max-pain',
    label: 'Max Pain',
    desc: 'The strike at which option sellers lose the least. Updated live every 60 seconds.',
  },
  {
    href: '/tools/mcx-pl-calculator',
    label: 'P&L Calculator',
    desc: 'Calculate futures profit and loss in INR. Lot sizes and tick values built in for every MCX commodity.',
  },
  {
    href: '/tools/mcx-bhavcopy',
    label: 'Bhavcopy Viewer',
    desc: 'Drop your MCX bhavcopy file to see futures, open interest, PCR and max pain by commodity. Read in your browser, not uploaded.',
  },
  {
    href: '/tools/mcx-basis',
    label: 'Commodity Basis',
    desc: 'MCX vs COMEX/international spread for Gold, Silver, Crude, and Copper. Updated every 15 minutes.',
  },
]

const SCHEMA = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type':     'CollectionPage',
      '@id':       'https://bhaavbrief.in/tools',
      name:        'MCX Analytics Tools',
      description: 'Free and Pro MCX analytics tools: IV Rank, Put-Call Ratio, Open Interest, Greeks, Max Pain, P&L Calculator, Bhavcopy, and Commodity Basis.',
      url:         'https://bhaavbrief.in/tools',
    },
    {
      '@type': 'ItemList',
      itemListElement: FREE_TOOLS.map((t, i) => ({
        '@type':  'ListItem',
        position: i + 1,
        url:      `https://bhaavbrief.in${t.href}`,
        name:     t.label,
      })),
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://bhaavbrief.in' },
        { '@type': 'ListItem', position: 2, name: 'Tools' },
      ],
    },
  ],
}

export default function ToolsPage() {
  return (
    <main className="bb-tools-page" style={{ maxWidth: 860, margin: '0 auto', padding: '1.5rem 1rem 4rem', fontFamily: 'var(--font-sans)' }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(SCHEMA) }} />
      <h1 style={{ fontFamily: 'var(--font-serif)', fontSize: '1.6rem', fontWeight: 700, color: 'var(--ink)', marginBottom: '0.25rem' }}>
        MCX Analytics Tools
      </h1>
      <p style={{ fontSize: '0.88rem', color: 'var(--ink-3)', marginBottom: '2.5rem' }}>
        Professional-grade tools for MCX commodity options traders. Pro analytics unlock the full analytical depth.
      </p>

      {/* Pro Tools */}
      <section className="bb-tools-pro" style={{ marginBottom: '2.5rem' }}>
        <h2 style={{ fontSize: '1rem', fontWeight: 600, color: 'var(--gold-dark)', marginBottom: '1rem' }}>
          Pro Tools
        </h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '0.75rem' }}>
          {PRO_TOOLS.map(t => (
            <Link key={t.href} href={t.href} style={{ textDecoration: 'none', color: 'inherit', display: 'block' }}>
              <Card padding="sm" hoverLift>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.5rem', marginBottom: '0.35rem' }}>
                  <span style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--ink)' }}>{t.label}</span>
                  <span style={{ fontSize: '0.65rem', background: 'var(--gold-pale)', color: 'var(--gold-dark)', padding: '1px 7px', borderRadius: 20, fontWeight: 700 }}>
                    PRO
                  </span>
                </div>
                <p style={{ fontSize: '0.8rem', color: 'var(--ink-3)', margin: 0, lineHeight: 1.45 }}>{t.desc}</p>
              </Card>
            </Link>
          ))}
        </div>
      </section>

      {/* Pro banner — hidden for already-subscribed Pro users */}
      <ProToolsBanner />

      {/* Free Tools */}
      <section className="bb-tools-free">
        <h2 style={{ fontSize: '1rem', fontWeight: 600, color: 'var(--up)', marginBottom: '1rem' }}>
          Free Data Tools
        </h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '0.75rem' }}>
          {FREE_TOOLS.map(t => (
            <Link
              key={t.href}
              href={t.href}
              className="free-tool-card"
              style={{
                display: 'block',
                border: '1px solid var(--border)',
                borderRadius: 8,
                padding: '0.9rem 1rem',
                textDecoration: 'none',
                color: 'inherit',
                background: 'var(--surface)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.5rem', marginBottom: '0.35rem' }}>
                <span style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--ink)' }}>{t.label}</span>
                <span style={{ fontSize: '0.65rem', background: '#EBF5EF', color: 'var(--up)', padding: '1px 7px', borderRadius: 20, fontWeight: 700 }}>
                  FREE
                </span>
              </div>
              <p style={{ fontSize: '0.8rem', color: 'var(--ink-3)', margin: 0, lineHeight: 1.45 }}>{t.desc}</p>
            </Link>
          ))}
        </div>
      </section>

      <style>{`
        .free-tool-card:hover { border-color: var(--gold) !important; }
      `}</style>
    </main>
  )
}
