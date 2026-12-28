import { getAllBriefs }   from '@/lib/briefs'
import { getAllArcs }     from '@/lib/arcs'
import { getAllEvents }   from '@/lib/events'
import { getAllResearch } from '@/lib/research'
import { getAllArticles } from '@/lib/articles'

export const revalidate = 3600 // rebuild sitemap cache every hour

const BASE = 'https://bhaavbrief.in'

// Articles are deliberately excluded from the main sitemap below (crawl-budget
// reasoning, see the comment near EVERGREEN_ARTICLE_SLUGS' use) — but a small,
// explicit allowlist of vetted evergreen pieces that keep resurfacing in AI
// retrieval samples long after the news-sitemap's 48h window has passed are
// worth the one-time editorial call to include. Add to this list deliberately,
// one article at a time, not in bulk.
const EVERGREEN_ARTICLE_SLUGS = [
  '2026-09-15-mcx-gold-premium-international-price',
]

// `lastmod` below is each route's real source-file last-commit date (captured
// once via `git log -1 --format=%cI`), not request time — a sitemap stamping
// every static page with "now" on every hourly regen is a non-credible
// freshness signal Google can learn to discount. Bump a page's `lastmod` by
// hand (to the real edit date) whenever you substantively change that route;
// don't let it silently go stale, but don't auto-generate it from `new Date()`
// either — that's the bug this replaced. Entries sharing one timestamp (the
// `/options/[commodity]` and `/commodities/[commodity]` families, and the six
// `/learn/[guide]` slugs) genuinely share one template file, so one real date
// is correct for all of them.
const STATIC_PAGES = [
  { url: BASE,                      lastmod: '2026-11-20T08:06:33Z', priority: '1.0', changefreq: 'daily'   },
  { url: `${BASE}/briefs`,          lastmod: '2026-09-30T17:58:02Z', priority: '0.9', changefreq: 'daily'   },
  { url: `${BASE}/markets`,         lastmod: '2026-11-12T09:40:09Z', priority: '0.8', changefreq: 'hourly'  },
  { url: `${BASE}/options`,         lastmod: '2026-11-23T09:59:25Z', priority: '0.9', changefreq: 'hourly'  },
  { url: `${BASE}/options/gold`,        lastmod: '2026-11-23T09:59:25Z', priority: '0.85', changefreq: 'hourly' },
  { url: `${BASE}/options/silver`,      lastmod: '2026-11-23T09:59:25Z', priority: '0.85', changefreq: 'hourly' },
  { url: `${BASE}/options/crude-oil`,   lastmod: '2026-11-23T09:59:25Z', priority: '0.85', changefreq: 'hourly' },
  { url: `${BASE}/options/natural-gas`, lastmod: '2026-11-23T09:59:25Z', priority: '0.8',  changefreq: 'hourly' },
  { url: `${BASE}/options/copper`,      lastmod: '2026-11-23T09:59:25Z', priority: '0.8',  changefreq: 'hourly' },
  { url: `${BASE}/options/gold-mini`,      lastmod: '2026-11-23T09:59:25Z', priority: '0.7', changefreq: 'hourly' },
  { url: `${BASE}/options/silver-mini`,    lastmod: '2026-11-23T09:59:25Z', priority: '0.7', changefreq: 'hourly' },
  { url: `${BASE}/options/crude-oil-mini`, lastmod: '2026-11-23T09:59:25Z', priority: '0.7', changefreq: 'hourly' },
  { url: `${BASE}/calendar`,        lastmod: '2026-11-14T19:03:01Z', priority: '0.8', changefreq: 'hourly'  },
  { url: `${BASE}/news`,            lastmod: '2026-11-12T08:37:52Z', priority: '0.8', changefreq: 'hourly'  },
  { url: `${BASE}/learn`,                            lastmod: '2026-11-06T03:00:04Z', priority: '0.7', changefreq: 'monthly' },
  { url: `${BASE}/learn/mcx-lot-sizes`,             lastmod: '2026-11-24T04:23:40Z', priority: '0.7', changefreq: 'monthly' },
  { url: `${BASE}/learn/mcx-margin-calculation`,    lastmod: '2026-09-30T18:06:44Z', priority: '0.7', changefreq: 'monthly' },
  { url: `${BASE}/learn/mcx-gold-contracts`,        lastmod: '2026-11-14T18:49:05Z', priority: '0.7', changefreq: 'monthly' },
  { url: `${BASE}/learn/mcx-commodity-tax-india`,   lastmod: '2026-09-30T18:06:44Z', priority: '0.7', changefreq: 'monthly' },
  { url: `${BASE}/learn/mcx-rollover`,              lastmod: '2026-09-30T18:06:44Z', priority: '0.7', changefreq: 'monthly' },
  { url: `${BASE}/learn/gold-etf-vs-mcx-gold`,     lastmod: '2026-09-30T18:06:44Z', priority: '0.7', changefreq: 'monthly' },
  { url: `${BASE}/learn/mcx-margin-calculator`,     lastmod: '2026-11-23T09:49:47Z', priority: '0.8', changefreq: 'daily'   },
  { url: `${BASE}/learn/best-time-to-trade-mcx`,   lastmod: '2026-09-30T18:06:44Z', priority: '0.7', changefreq: 'monthly' },
  { url: `${BASE}/learn/why-usdinr-affects-mcx-gold`, lastmod: '2026-09-30T18:06:44Z', priority: '0.7', changefreq: 'monthly' },
  { url: `${BASE}/learn/what-is-comex`,                 lastmod: '2026-09-30T18:06:44Z', priority: '0.8', changefreq: 'monthly' },
  { url: `${BASE}/learn/mcx-contract-expiry`,          lastmod: '2026-09-30T18:06:44Z', priority: '0.7', changefreq: 'monthly' },
  { url: `${BASE}/learn/mcx-electricity-contract`,     lastmod: '2026-09-30T18:06:44Z', priority: '0.7', changefreq: 'monthly' },
  { url: `${BASE}/learn/comex-vs-mcx-gold`,            lastmod: '2026-09-30T18:06:44Z', priority: '0.7', changefreq: 'monthly' },
  { url: `${BASE}/learn/mcx-circuit-limits`,           lastmod: '2026-09-30T18:06:44Z', priority: '0.7', changefreq: 'monthly' },
  { url: `${BASE}/learn/how-much-money-to-start-mcx-trading`, lastmod: '2026-09-30T18:06:44Z', priority: '0.8', changefreq: 'monthly' },
  { url: `${BASE}/learn/mcx-gold-vs-physical-gold`,   lastmod: '2026-09-30T18:06:44Z', priority: '0.8', changefreq: 'monthly' },
  { url: `${BASE}/learn/which-mcx-commodity-to-trade`, lastmod: '2026-09-30T18:06:44Z', priority: '0.8', changefreq: 'monthly' },
  { url: `${BASE}/learn/mcx-trading-hours`,            lastmod: '2026-11-23T10:05:08Z', priority: '0.8', changefreq: 'monthly' },
  { url: `${BASE}/learn/mcx-order-types`,              lastmod: '2026-09-30T18:06:44Z', priority: '0.8', changefreq: 'monthly' },
  // New evergreen Learn URLs. Existing sitemap entries above are intentionally untouched.
  { url: `${BASE}/learn/mcx-holidays`,                 lastmod: '2026-12-28T08:00:00Z', priority: '0.8', changefreq: 'weekly' },
  { url: `${BASE}/learn/mcx-silver-contracts`,         lastmod: '2026-11-24T04:23:40Z', priority: '0.7', changefreq: 'monthly' },
  { url: `${BASE}/learn/mcx-crude-oil-contracts`,      lastmod: '2026-11-24T04:23:40Z', priority: '0.7', changefreq: 'monthly' },
  { url: `${BASE}/learn/mcx-natural-gas-contracts`,    lastmod: '2026-11-24T04:23:40Z', priority: '0.7', changefreq: 'monthly' },
  { url: `${BASE}/learn/mcx-open-interest-explained`,  lastmod: '2026-11-24T04:23:40Z', priority: '0.7', changefreq: 'monthly' },
  { url: `${BASE}/learn/mcx-import-parity-explained`,  lastmod: '2026-11-24T04:23:40Z', priority: '0.7', changefreq: 'monthly' },
  { url: `${BASE}/learn/mcx-contango-backwardation`,   lastmod: '2026-11-24T04:23:40Z', priority: '0.7', changefreq: 'monthly' },
  { url: `${BASE}/invest`,          lastmod: '2026-09-01T09:35:06Z', priority: '0.5', changefreq: 'monthly' },
  { url: `${BASE}/event-impact-data`, lastmod: '2026-09-30T17:58:02Z', priority: '0.6', changefreq: 'weekly' },
  { url: `${BASE}/about`,           lastmod: '2026-11-12T08:37:52Z', priority: '0.4', changefreq: 'monthly' },
  { url: `${BASE}/privacy`,         lastmod: '2026-09-01T09:03:56Z', priority: '0.2', changefreq: 'yearly'  },
  { url: `${BASE}/terms`,           lastmod: '2026-11-12T08:37:52Z', priority: '0.2', changefreq: 'yearly'  },
  { url: `${BASE}/commodities/gold`,        lastmod: '2026-11-24T05:17:29Z', priority: '0.9', changefreq: 'hourly' },
  { url: `${BASE}/commodities/silver`,      lastmod: '2026-11-24T05:17:29Z', priority: '0.9', changefreq: 'hourly' },
  { url: `${BASE}/commodities/crude-oil`,   lastmod: '2026-11-24T05:17:29Z', priority: '0.9', changefreq: 'hourly' },
  { url: `${BASE}/commodities/copper`,      lastmod: '2026-11-24T05:17:29Z', priority: '0.8', changefreq: 'hourly' },
  { url: `${BASE}/commodities/natural-gas`, lastmod: '2026-11-24T05:17:29Z', priority: '0.8', changefreq: 'hourly' },
  { url: `${BASE}/commodities/zinc`,        lastmod: '2026-11-24T05:17:29Z', priority: '0.7', changefreq: 'hourly' },
  { url: `${BASE}/commodities/aluminium`,   lastmod: '2026-11-24T05:17:29Z', priority: '0.7', changefreq: 'hourly' },
  { url: `${BASE}/commodities/lead`,        lastmod: '2026-11-24T05:17:29Z', priority: '0.7', changefreq: 'hourly' },
  { url: `${BASE}/commodities/nickel`,      lastmod: '2026-11-24T05:17:29Z', priority: '0.7', changefreq: 'hourly' },
  { url: `${BASE}/commodities/electricity`, lastmod: '2026-11-24T05:17:29Z', priority: '0.7', changefreq: 'hourly' },
  { url: `${BASE}/options/strategy`,        lastmod: '2026-11-12T09:40:09Z', priority: '0.7', changefreq: 'monthly'},
  { url: `${BASE}/methodology`,             lastmod: '2026-09-30T17:58:02Z', priority: '0.5', changefreq: 'monthly'},
  { url: `${BASE}/pro`,                     lastmod: '2026-11-14T18:59:47Z', priority: '0.8', changefreq: 'daily'  },
  { url: `${BASE}/research`,                lastmod: '2026-09-25T15:42:37Z', priority: '0.8', changefreq: 'daily'  },
  { url: `${BASE}/basis`,                   lastmod: '2026-11-24T04:24:59Z', priority: '0.7', changefreq: 'hourly' },
  { url: `${BASE}/tools`,                   lastmod: '2026-11-14T18:59:47Z', priority: '0.6', changefreq: 'weekly' },
  { url: `${BASE}/tools/mcx-basis`,         lastmod: '2026-11-23T11:45:26Z', priority: '0.6', changefreq: 'daily'  },
  { url: `${BASE}/tools/mcx-bhavcopy`,      lastmod: '2026-11-14T19:15:55Z', priority: '0.6', changefreq: 'daily'  },
  { url: `${BASE}/tools/mcx-greeks`,        lastmod: '2026-10-01T17:00:16Z', priority: '0.6', changefreq: 'daily'  },
  { url: `${BASE}/tools/mcx-iv-rank`,       lastmod: '2026-10-01T16:32:00Z', priority: '0.6', changefreq: 'daily'  },
  { url: `${BASE}/tools/mcx-max-pain`,      lastmod: '2026-10-01T17:00:16Z', priority: '0.6', changefreq: 'daily'  },
  { url: `${BASE}/tools/mcx-open-interest`, lastmod: '2026-10-01T17:09:38Z', priority: '0.6', changefreq: 'daily'  },
  { url: `${BASE}/tools/mcx-pcr`,           lastmod: '2026-10-01T17:00:16Z', priority: '0.6', changefreq: 'daily'  },
  { url: `${BASE}/tools/mcx-pl-calculator`, lastmod: '2026-09-01T09:35:06Z', priority: '0.6', changefreq: 'daily'  },
]

function entry(url: string, lastmod: string, changefreq: string, priority: string): string {
  return `  <url>\n    <loc>${url}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>${changefreq}</changefreq>\n    <priority>${priority}</priority>\n  </url>`
}

export async function GET() {
  try {
    const now = new Date().toISOString()
    const [briefs, events, articles] = await Promise.all([
      getAllBriefs(),
      getAllEvents(),
      getAllArticles(),
    ])
    const arcs = getAllArcs()

    const staticEntries = STATIC_PAGES.map(p =>
      entry(p.url, p.lastmod ?? now, p.changefreq, p.priority)
    )

    const briefEntries = briefs.map(b =>
      entry(`${BASE}/briefs/${b.urlSlug}`, b.date ? new Date(b.date).toISOString() : now, 'never', '0.8')
    )

    const researchEntries = getAllResearch()
      .filter(r => r.published)
      .map(r =>
        entry(`${BASE}/research/${r.slug}`, r.date ? new Date(r.date).toISOString() : now, 'never', '0.7')
      )

    // /flash and most of /articles are deliberately excluded from
    // sitemap.xml — high volume (~350+ URLs) and covered separately by
    // news-sitemap.xml for Google News/Discover discovery (48h window).
    // Keeping them out of the general sitemap prevents crawl budget dilution
    // without blocking indexation (pages are indexable; news-sitemap handles
    // fresh discovery). EVERGREEN_ARTICLE_SLUGS is the one deliberate,
    // explicit exception: a small, hand-picked set of articles worth
    // long-term sitemap presence, not a reopening of the bulk exclusion.
    const evergreenArticleEntries = articles
      .filter(a => EVERGREEN_ARTICLE_SLUGS.includes(a.slug))
      .map(a =>
        entry(`${BASE}/articles/${a.slug}`, a.date ? new Date(a.date).toISOString() : now, 'monthly', '0.5')
      )

    const arcEntries = arcs.map(a =>
      entry(`${BASE}/arcs/${a.id}`, a.startDate ? new Date(a.startDate).toISOString() : now, a.status === 'active' ? 'daily' : 'never', '0.6')
    )

    const eventEntries = events.map(e =>
      entry(`${BASE}/events/${e.slug}`, e.date ? new Date(e.date).toISOString() : now, 'never', '0.6')
    )

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[...staticEntries, ...briefEntries, ...researchEntries, ...evergreenArticleEntries, ...arcEntries, ...eventEntries].join('\n')}
</urlset>`

    return new Response(xml, {
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=3600, stale-while-revalidate=1800',
      },
    })
  } catch (err) {
    console.error('Sitemap generation failed:', err)
    // Return an empty-but-valid sitemap so Google sees zero URLs, not one
    // stale URL that would cause it to de-index everything else.
    const fallback = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
</urlset>`
    return new Response(fallback, {
      headers: { 'Content-Type': 'application/xml; charset=utf-8' },
    })
  }
}
