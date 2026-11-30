import { getAllArticles } from '@/lib/articles'

// Sitemap, not user content — P-03 exempt (config/revalidate.mjs
// LIVE_DATA_EXEMPT). 1800s literal required by Next (can't import
// REVALIDATE.THIRTY_MIN here), matches news-sitemap.xml's cadence.
export const revalidate = 1800

const BASE = 'https://bhaavbrief.in'

// Articles are deliberately excluded from sitemap.xml (crawl-budget) and
// only covered by news-sitemap.xml for the first 48h (Google News/Discover
// window). That leaves a 48h-to-forever gap with zero sitemap signal, which
// GSC flagged as ~310 pages "Crawled/Discovered - currently not indexed"
// (2026-11-30). This sitemap fills exactly that gap with a rolling 30-day
// window — additive only, does not touch sitemap.xml or news-sitemap.xml,
// so it can't affect anything already indexed through those. The window
// keeps this list short (~daily article volume, nowhere near sitemap.xml's
// excluded ~350+ URLs) and self-pruning as entries age past 30 days.
const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000

function entry(url: string, lastmod: string): string {
  return `  <url>\n    <loc>${url}</loc>\n    <lastmod>${lastmod}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>0.5</priority>\n  </url>`
}

export async function GET() {
  try {
    const articles = await getAllArticles()
    const cutoff = Date.now() - THIRTY_DAYS

    const entries = articles
      .filter(a => { const ts = new Date(a.date).getTime(); return !isNaN(ts) && ts >= cutoff })
      .map(a => entry(`${BASE}/articles/${a.slug}`, new Date(a.date).toISOString()))

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.join('\n')}
</urlset>`

    return new Response(xml, {
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=1800, stale-while-revalidate=900',
      },
    })
  } catch (err) {
    console.error('Articles sitemap generation failed:', err)
    // Same reasoning as sitemap.xml's catch: an empty-but-valid sitemap is
    // safe (zero URLs); a stale one risks a mass de-index signal.
    const fallback = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
</urlset>`
    return new Response(fallback, {
      headers: { 'Content-Type': 'application/xml; charset=utf-8' },
    })
  }
}
