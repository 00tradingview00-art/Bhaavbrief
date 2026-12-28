import fs from 'node:fs'
import path from 'node:path'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import type { ContractSpecs } from '@/components/LearnPage'
import SectionTabs from '@/components/SectionTabs'
import { safeJsonLd } from '@/lib/seo'

// Code-split — LearnPage is ~1,130 lines of client JS. Server-rendered
// (default ssr:true) so this only defers the client bundle out of the main
// chunk until hydration.
const LearnPage = dynamic(() => import('@/components/LearnPage'))

export const metadata = {
  title: 'Learn MCX Trading — All Contracts, Lot Sizes, Margins & Taxation',
  description: 'Complete MCX commodity guide for Indian traders. All contracts and lot sizes (Gold Mini, Silver Micro, Crude Mini, Copper, Zinc, Nickel), margin calculation, rollover, NSE Gold vs MCX Gold, hedging, and taxation — all in one place.',
  keywords: [
    'MCX gold mini lot size margin 2026',
    'MCX silver mini micro lot size India',
    'MCX crude oil mini contract lot size',
    'MCX copper zinc nickel lot size India',
    'MCX all commodity lot size list 2026',
    'MCX natural gas contract size margin',
    'MCX aluminium lead lot size India',
    'how to rollover MCX futures contract',
    'contango backwardation MCX explained',
    'NSE gold futures vs MCX gold 2026',
    'how jewellers hedge gold price India',
    'MCX commodity margin calculation India',
    'MCX trading for beginners India',
    'MCX contract expiry dates 2026',
  ],
  alternates: { canonical: 'https://bhaavbrief.in/learn' },
  openGraph: {
    title: 'Learn MCX Trading — Lot Sizes, Margins, Rollover, Taxation | BhaavBrief',
    description: 'MCX lot sizes, margin, rollover, contango, NSE vs MCX gold, merchant hedging, and commodity taxation — explained clearly for Indian traders.',
    url: 'https://bhaavbrief.in/learn',
    siteName: 'BhaavBrief',
    type: 'website' as const,
    locale: 'en_IN',
  },
  twitter: { card: 'summary' as const, title: 'Learn MCX Trading | BhaavBrief', description: 'MCX lot sizes, margin, rollover, NSE vs MCX gold, merchant hedging and taxation — explained for Indian traders.', site: '@bhaavbrief' },
}

function loadContractSpecs(): ContractSpecs | null {
  try {
    const file = path.join(process.cwd(), 'data/contract-specs.json')
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

const FAQ_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: [
    {
      '@type': 'Question',
      name: 'What is MCX and how does it work?',
      acceptedAnswer: { '@type': 'Answer', text: 'MCX (Multi Commodity Exchange of India) is India\'s largest commodity derivatives exchange, regulated by SEBI. It lets traders buy and sell standardised futures contracts on commodities like gold, silver, crude oil, copper and natural gas. You pay a small margin (5–10% of contract value) to control the full contract, and profits/losses are settled daily via mark-to-market.' },
    },
    {
      '@type': 'Question',
      name: 'What is the MCX Gold lot size in 2026?',
      acceptedAnswer: { '@type': 'Answer', text: 'The MCX Gold standard contract lot size is 1 kg (1,000 grams), quoted in ₹ per 10 grams. There is also a Gold Mini contract with a 100g lot size, which requires significantly lower margin (approximately ₹55,000–₹75,000) and is more accessible for retail traders.' },
    },
    {
      '@type': 'Question',
      name: 'How do you rollover an MCX futures contract?',
      acceptedAnswer: { '@type': 'Answer', text: 'To rollover an MCX futures contract, you sell your current near-month position and simultaneously buy the next month\'s contract before the expiry date. The price difference between the two months is the roll cost (in contango) or roll benefit (in backwardation). For MCX Crude, roll cost is typically ₹1,000–₹3,000 per lot.' },
    },
    {
      '@type': 'Question',
      name: 'What is contango and backwardation in MCX?',
      acceptedAnswer: { '@type': 'Answer', text: 'Contango is when the far-month futures price is higher than the near-month price — the normal state for most commodities due to storage and financing costs. Backwardation is when the near-month price is higher than far-month, signalling tight immediate supply. In contango, rolling positions costs money each month; in backwardation, rolling earns money.' },
    },
    {
      '@type': 'Question',
      name: 'What is the difference between NSE Gold Futures and MCX Gold?',
      acceptedAnswer: { '@type': 'Answer', text: 'MCX Gold has ~98% market share, deeper liquidity, tighter spreads, and trades until 11:30 PM IST (11:55 PM from early November to mid-March), capturing US market moves. NSE Gold Futures launched in November 2023 with lower margin requirements and work with existing equity demat accounts, but have thinner liquidity than MCX. Most active traders should use MCX Gold; NSE Gold suits traders who already have an equity account and trade only during day hours.' },
    },
    {
      '@type': 'Question',
      name: 'Why does MCX gold price change when the rupee weakens?',
      acceptedAnswer: { '@type': 'Answer', text: 'MCX gold is priced in Indian rupees but tracks COMEX gold (priced in US dollars). When the rupee weakens against the dollar, it takes more rupees to buy the same amount of gold — so MCX gold rises even if the international price is flat. A 2% rupee depreciation alone can add ₹2,000–₹2,500 per 10g to MCX gold.' },
    },
    {
      '@type': 'Question',
      name: 'How do jewellers hedge gold price risk in India?',
      acceptedAnswer: { '@type': 'Answer', text: 'Jewellers hedge by buying MCX Gold futures when they receive a customer order, locking in today\'s price. When they buy physical gold 30–45 days later at the prevailing (higher) price, they simultaneously sell the futures. The profit on the futures position offsets the higher physical purchase cost, protecting their margin.' },
    },
    {
      '@type': 'Question',
      name: 'How is commodity trading taxed in India?',
      acceptedAnswer: { '@type': 'Answer', text: 'MCX commodity futures profits are taxed as non-speculative business income at your applicable income slab rate — there is no LTCG benefit. Losses can be carried forward for 8 years. CTT (Commodity Transaction Tax) of 0.01% applies on the sell side for non-agricultural commodities and is deductible as a business expense. You must file ITR-3.' },
    },
    {
      '@type': 'Question',
      name: 'MCX Gold or Gold ETF — which is better?',
      acceptedAnswer: { '@type': 'Answer', text: 'MCX Gold is for active trading with ~16x leverage, monthly expiry management, and no SIP option. Gold ETF is for long-term wealth accumulation with no leverage, no expiry, SIP from ₹500/month, and 12.5% LTCG tax after 12 months. For most retail investors without daily monitoring capacity, Gold ETF or Gold FoF is more suitable. MCX Gold suits dedicated traders with risk capital.' },
    },
  ],
}

const MORE_GUIDES = [
  {
    title: 'MCX Margin Calculator 2026',
    desc: 'Exact SPAN margin for every MCX contract — Gold, Silver, Crude, Copper, Zinc and more. Updated daily with live prices.',
    href: '/learn/mcx-margin-calculator',
    tag: 'Tool',
  },
  {
    title: 'Best Time to Trade MCX in India',
    desc: 'Morning vs evening session, COMEX overlap window, EIA timing, and when NOT to trade — a complete timing guide.',
    href: '/learn/best-time-to-trade-mcx',
    tag: 'Strategy',
  },
  {
    title: 'Why USD/INR Moves MCX Gold Price',
    desc: 'The rupee-dollar link explained with the import parity formula, live worked examples, and how to use it as a trading signal.',
    href: '/learn/why-usdinr-affects-mcx-gold',
    tag: 'Education',
  },
  {
    title: 'MCX Lot Sizes & All Contracts',
    desc: 'Every MCX contract: lot sizes, tick sizes, contract values and margins for Gold, Silver, Crude, Copper, Zinc, Lead, Nickel.',
    href: '/learn/mcx-lot-sizes',
    tag: 'Reference',
  },
  {
    title: 'MCX Futures Rollover Guide',
    desc: 'When to rollover, how to calculate rollover cost, worked examples for Crude and Gold, and common mistakes.',
    href: '/learn/mcx-rollover',
    tag: 'Trading',
  },
  {
    title: 'MCX Commodity Tax Guide',
    desc: 'Complete India tax guide: income slab on profits, CTT, ITR-3 filing, loss carry-forward, and what brokers don\'t tell you.',
    href: '/learn/mcx-commodity-tax-india',
    tag: 'Tax',
  },
  {
    title: 'What is COMEX? Explained for MCX Traders',
    desc: 'COMEX is where world gold prices are set in New York. Learn what COMEX is, why it controls MCX gold, COMEX trading hours in IST, and how to track it from India — starting from zero.',
    href: '/learn/what-is-comex',
    tag: 'Beginner',
  },
  {
    title: 'MCX Contract Expiry Dates 2026',
    desc: 'When do MCX gold, silver, crude oil, and copper contracts expire? DVCAL settlement, exit vs rollover timing, and what happens if you forget.',
    href: '/learn/mcx-contract-expiry',
    tag: 'Reference',
  },
  {
    title: 'COMEX vs MCX Gold Price',
    desc: 'Why MCX gold trades at a premium to COMEX — import parity formula, duty structure, USD/INR role, and how to convert between them.',
    href: '/learn/comex-vs-mcx-gold',
    tag: 'Education',
  },
  {
    title: 'MCX Circuit Limits 2026',
    desc: 'Daily price bands for gold, silver, crude oil and copper. Two-stage circuit system, when circuits trigger, and what to do when your position is frozen.',
    href: '/learn/mcx-circuit-limits',
    tag: 'Reference',
  },
  {
    title: 'How Much Money to Start MCX Trading?',
    desc: 'Exact capital needed for every MCX contract: ₹8,000–15,000 for Crude Mini, ₹1,00,000–1,25,000 for Gold Mini. Why margin alone is never enough.',
    href: '/learn/how-much-money-to-start-mcx-trading',
    tag: 'Beginner',
  },
  {
    title: 'MCX Gold vs Physical Gold India',
    desc: 'MCX gold is a futures contract, not real gold. Learn the difference, minimum investment, delivery process, and who should use each.',
    href: '/learn/mcx-gold-vs-physical-gold',
    tag: 'Beginner',
  },
  {
    title: 'Which MCX Commodity Should I Trade?',
    desc: 'Crude Mini for under ₹50,000. Gold Mini for ₹1–1.5 lakh. Full decision matrix: capital, risk, screen time, and best trading hours for every MCX commodity.',
    href: '/learn/which-mcx-commodity-to-trade',
    tag: 'Beginner',
  },
  {
    title: 'MCX Trading Hours India 2026',
    desc: 'MCX is open 9:00 AM to 11:30 PM IST (11:55 PM early Nov to mid-Mar) — not 5 PM like the stock market. Session quality guide, best windows by commodity, EIA timing, and when NOT to trade.',
    href: '/learn/mcx-trading-hours',
    tag: 'Beginner',
  },
  {
    title: 'MCX Holidays 2027 and 2026',
    desc: 'Is MCX open today? Every MCX holiday with morning and evening session status, and the next holiday coming up.',
    href: '/learn/mcx-holidays',
    tag: 'Reference',
  },
  {
    title: 'MCX Order Types — Limit, SL, SL-M Explained',
    desc: 'Market order, Limit order, SL, and SL-M explained for MCX India. The stop loss mistake most beginners make — and how to place the right order for every situation.',
    href: '/learn/mcx-order-types',
    tag: 'Beginner',
  },
  {
    title: 'MCX Gold Contracts — Standard, Mini, Guinea & Petal',
    desc: 'All four MCX gold contracts compared: Gold Standard (1 kg), Gold Mini (100g), Gold Guinea (8g), Gold Petal (1g). Lot sizes, live contract values, margin, and which one to trade.',
    href: '/learn/mcx-gold-contracts',
    tag: 'Reference',
  },
  {
    title: 'MCX Margin Calculation Explained',
    desc: 'SPAN margin vs exposure margin, worked examples for Gold Mini, Crude Mini, Silver and Copper, and how MCX margin calls actually work.',
    href: '/learn/mcx-margin-calculation',
    tag: 'Education',
  },
  {
    title: 'MCX Gold vs Gold ETF — Which Is Better?',
    desc: 'Tax treatment, capital requirements, leverage, liquidity, SIP options, and the LTCG rules — a full comparison for Indian investors deciding between MCX gold futures and a Gold ETF.',
    href: '/learn/gold-etf-vs-mcx-gold',
    tag: 'Education',
  },
]

export default function Page() {
  const specs = loadContractSpecs()
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(FAQ_SCHEMA) }} />
      <div style={{ maxWidth: 860, margin: '0 auto', padding: '24px 16px 0' }}>
        <SectionTabs
          active="/learn"
          tabs={[
            { label: 'MCX Trading', href: '/learn' },
            { label: 'Investing',   href: '/invest' },
          ]}
        />
      </div>
      <LearnPage specs={specs} />

      {/* Deep-dive guides index */}
      <div style={{ maxWidth: 860, margin: '0 auto', padding: '0 16px 64px' }}>
        <h2 style={{ fontFamily: 'var(--font-serif)', fontSize: 22, fontWeight: 500, color: 'var(--ink)', marginBottom: 6 }}>
          In-Depth MCX Guides
        </h2>
        <p style={{ fontSize: 14, color: 'var(--ink-4)', marginBottom: 24 }}>
          How MCX works — contracts, margins, lot sizes, and how global prices become Indian prices.
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 14 }}>
          {MORE_GUIDES.map(g => (
            <Link key={g.href} href={g.href} style={{ textDecoration: 'none' }}>
              <div style={{
                background: 'var(--surface-1)', border: '1px solid var(--border)',
                borderRadius: 6, padding: '18px 20px', height: '100%',
                transition: 'border-color 0.15s',
              }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--gold)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8 }}>
                  {g.tag}
                </div>
                <div style={{ fontFamily: 'var(--font-serif)', fontSize: 16, fontWeight: 500, color: 'var(--ink)', marginBottom: 8, lineHeight: 1.3 }}>
                  {g.title}
                </div>
                <div style={{ fontSize: 13, color: 'var(--ink-4)', lineHeight: 1.6 }}>
                  {g.desc}
                </div>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </>
  )
}
