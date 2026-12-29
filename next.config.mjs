// Content-Security-Policy, shipped as Report-Only first: browsers log what
// it WOULD block (DevTools console) without blocking anything, so it can be
// checked against real traffic before being enforced. The site had no CSP.
// Sources: Next.js inline bootstrap/JSON-LD ('unsafe-inline'), Google
// Analytics, PostHog, Clerk (clerk.bhaavbrief.in; *.clerk.accounts.dev for
// dev keys; Cloudflare Turnstile for bot checks), Cashfree checkout, Vercel
// Analytics, Google Fonts, remote images (Pexels covers etc.). Checked
// against the origins the home, Pro and sign-in pages actually load.
const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://www.googletagmanager.com https://*.posthog.com https://clerk.bhaavbrief.in https://*.clerk.accounts.dev https://challenges.cloudflare.com https://sdk.cashfree.com https://va.vercel-scripts.com",
  "connect-src 'self' https://*.google-analytics.com https://analytics.google.com https://*.analytics.google.com https://www.googletagmanager.com https://*.posthog.com https://clerk.bhaavbrief.in https://*.clerk.accounts.dev https://clerk-telemetry.com https://*.cashfree.com https://vitals.vercel-insights.com",
  "img-src 'self' data: blob: https:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://clerk.bhaavbrief.in https://*.clerk.accounts.dev",
  "font-src 'self' data: https://fonts.gstatic.com",
  "frame-src https://*.cashfree.com https://challenges.cloudflare.com https://clerk.bhaavbrief.in",
  "worker-src 'self' blob:",
  "form-action 'self' https://*.cashfree.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join('; ')

/** @type {import('next').NextConfig} */
// Briefs hidden on 29 Dec 2026: the story rested on a wrong world price move
// (measured from the wrong earlier close). The files stay, published: false.
const WITHDRAWN_BRIEFS = [
  '2026-06-17-mcx-open-17-jun-2026-crude-crash-pulls-metals-down',
  '2026-07-03-comex-gold-hits-4196-as-safe-haven-demand-overwhelms-rate-caution',
  '2026-07-09-oil-jumps-6-as-middle-east-tensions-fracture-golds-safe-haven-logic',
  '2026-07-15-gold-breaks-4043-as-crude-jumps-25-two-rallies-one-question',
  '2026-07-24-oil-at-9992-and-gold-selling-off-the-market-is-splitting',
  '2026-08-19-silver-drops-45-as-oil-climbs-the-premium-is-splitting',
  '2026-09-07-war-trade-cracks-gold-falls-2960-while-comex-holds',
  '2026-09-18-silver-surges-33-as-gold-holds-crude-retreats-from-its-own-story',
  '2026-09-25-brent-jumps-to-105-while-gold-falls-the-market-is-confused',
  '2026-10-28-fomc-night-and-brents-5-drop-reshape-every-indian-commodity-price',
  '2026-11-13-henry-hub-jumps-4-cold-air-is-doing-what-opec-cannot',
  '2026-11-27-wti-jumps-364-silver-surges-62-geopolitical-premium-rebuilds',
  '2026-12-03-silver-surges-325-as-gold-breaks-1768-above-edition-158',
]
const WITHDRAWN_EDITIONS = ['edition-045', 'edition-057', 'edition-061', 'edition-065', 'edition-071', 'edition-089', 'edition-101', 'edition-109', 'edition-114', 'edition-135', 'edition-146', 'edition-155', 'edition-159']

// Pro weekly notes withdrawn 29 Dec 2026: they drew on alerts since removed
// as wrong. The files stay, published: false.
const WITHDRAWN_RESEARCH = [
  '2026-09-26-weekly-catalyst',
  '2026-10-03-weekly-catalyst',
  '2026-10-10-weekly-catalyst',
  '2026-10-17-weekly-catalyst',
  '2026-10-24-weekly-catalyst',
  '2026-10-31-weekly-catalyst',
  '2026-11-07-weekly-catalyst',
  '2026-11-14-weekly-catalyst',
  '2026-11-21-weekly-catalyst',
  '2026-12-05-weekly-catalyst',
  '2026-12-13-weekly-catalyst',
  '2026-12-19-weekly-catalyst',
  '2026-12-26-weekly-catalyst',
]

const nextConfig = {
  pageExtensions: ['js', 'jsx', 'ts', 'tsx', 'md', 'mdx'],
  experimental: {
    mdxRs: false,
  },
  // Files read from disk at request time — listed explicitly so the
  // serverless bundles always ship them, rather than relying on tracing:
  // - the holiday calendar, for every route that asks "is today a trading
  //   day" (scripts/lib/holidays.js);
  // - the daily history files, for /api/pro/data (lib/correlation.ts).
  outputFileTracingIncludes: {
    '/**': ['./data/market-holidays.json', './data/mcx-partial-holidays.json', './data/mcx-open-days.json'],
    '/api/pro/data': ['./data/history/**'],
  },
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'images.pexels.com' },
    ],
    // Sitewide next/image usage is just the nav logo (components/Nav.tsx) —
    // rarely changes, so cache the optimizer output long instead of Next's
    // 60s default.
    minimumCacheTTL: 31536000,
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options',    value: 'nosniff' },
          { key: 'X-Frame-Options',            value: 'DENY' },
          { key: 'X-XSS-Protection',           value: '1; mode=block' },
          { key: 'Referrer-Policy',            value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy',         value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Strict-Transport-Security',  value: 'max-age=63072000; includeSubDomains; preload' },
          { key: 'Content-Security-Policy-Report-Only', value: CSP_REPORT_ONLY },
        ],
      },
      // Raw /public files (logos, self-hosted web fonts) serve max-age=0 by
      // default — long-cache them since they change rarely; rename the file
      // rather than overwriting in place if one is ever replaced. The woff2
      // files under /fonts/web already carry a content hash in their name for
      // exactly that reason (see app/fonts.css).
      {
        source: '/:all*(png|jpg|jpeg|gif|svg|webp|ico|woff2)',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
      // dev.bhaavbrief.in is the staging domain (real Cashfree sandbox testing,
      // see IS_STAGING in .env.example) — never indexable. app/robots.ts also
      // returns a blanket disallow there; this is the belt-and-suspenders header
      // in case anything crawls a page directly without checking robots.txt first.
      {
        source: '/(.*)',
        has: [{ type: 'host', value: 'dev.bhaavbrief.in' }],
        headers: [
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
    ]
  },
  async redirects() {
    return [
      // www.bhaavbrief.in and bhaavbrief.in were both indexable, splitting authority
      // and duplicating pages (e.g. /learn showed as two separate URLs in Semrush).
      // The primary fix is a Vercel dashboard domain redirect; this is the fallback
      // for any request that reaches the app on the www host regardless.
      {
        source: '/:path*',
        has: [{ type: 'host', value: 'www.bhaavbrief.in' }],
        destination: 'https://bhaavbrief.in/:path*',
        permanent: true,
      },
      { source: '/articles', destination: '/news', permanent: true },
      // /events listed a single July write-up and nothing linked to it; the
      // calendar is where events live. Individual /events/[slug] pages stay.
      { source: '/events', destination: '/calendar', permanent: true },
      // Instagram bio link — sends visitors to markets
      { source: '/ig', destination: '/markets', permanent: false },
      // Broken "ay2026" slugs (slug-generator bug, capital M stripped from "May")
      { source: '/articles/:slug(.*ay2026.*)', destination: '/briefs', permanent: true },
      { source: '/briefs/:slug(.*ay2026.*)',   destination: '/briefs', permanent: true },
      ...[...WITHDRAWN_BRIEFS, ...WITHDRAWN_EDITIONS].map(slug => ({ source: `/briefs/${slug}`, destination: '/briefs', permanent: false })),
      ...WITHDRAWN_RESEARCH.map(slug => ({ source: `/research/${slug}`, destination: '/research', permanent: false })),
      // Duplicate evening close briefs published for the same session (two
      // workflow runs minutes apart, 21 & 22 Sep 2026 — see
      // evening-close-brief.yml's checkout note). The first-published brief
      // of each pair is kept; the later copy points to it.
      { source: '/articles/2026-09-21-mcx-close-22sep2026-natgas-leads-selloff', destination: '/articles/2026-09-21-mcx-close-22sep2026-natgas-selloff', permanent: true },
      { source: '/articles/2026-09-22-mcx-close-23sep2026-natgas-surge', destination: '/articles/2026-09-22-mcx-close-23sep2026-silver-surge-crude-plunge', permanent: true },
    ]
  },
}

export default nextConfig
