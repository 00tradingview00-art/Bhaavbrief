import { getResearchBySlug } from '@/lib/research'
import { auth } from '@clerk/nextjs/server'
import { isProUser } from '@/lib/subscription'
import { MDXRemote } from 'next-mdx-remote/rsc'
import remarkGfm from 'remark-gfm'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { safeJsonLd } from '@/lib/seo'
import ProBlurGate from '@/components/ProBlurGate'

// Deliberately not ISR/SSG: this page's render branches structurally on
// isProUser() (full article vs. teaser+blur). generateStaticParams would
// pre-render at build time with no request context, so isPro would always
// resolve false and a real Pro subscriber would never receive the full
// <MDXRemote> content — only the teaser ever gets rendered into the HTML for
// anyone to reveal client-side. Confirmed: adding force-dynamic alongside a
// still-present generateStaticParams did NOT change the build's SSG output
// for this route on Next 15.5.20 (verified via a clean `npm run build`), so
// generateStaticParams is removed entirely rather than left in place.
// force-dynamic re-runs the Pro check per request (same pattern already used
// by app/options/strategy/page.tsx); anonymous/crawler requests still get the
// teaser-only server render, unchanged.
export const dynamic = 'force-dynamic'

const MDX_OPTIONS = { mdxOptions: { remarkPlugins: [remarkGfm] } }

// Tables only: the rest of the article keeps its existing look. Scrolls inside
// its own box on a phone instead of widening the page.
const MDX_COMPONENTS = {
  table: (props: React.ComponentProps<'table'>) => (
    <div style={{ overflowX: 'auto', margin: '1rem 0' }}>
      <table {...props} style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem', lineHeight: 1.5 }} />
    </div>
  ),
  th: (props: React.ComponentProps<'th'>) => (
    <th {...props} style={{ textAlign: 'left', padding: '6px 12px 6px 0', color: 'var(--ink)', fontWeight: 600, borderBottom: '1px solid var(--rule)' }} />
  ),
  td: (props: React.ComponentProps<'td'>) => (
    <td {...props} style={{ padding: '7px 12px 7px 0', borderBottom: '0.5px solid var(--rule)', verticalAlign: 'top' }} />
  ),
}

interface Props {
  params: Promise<{ slug: string }>
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  const article = getResearchBySlug(slug)
  if (!article) return {}

  const { meta } = article
  const canonical = `https://bhaavbrief.in/research/${slug}`

  return {
    title:       `${meta.title} — BhaavBrief Pro`,
    description: meta.description,
    keywords:    meta.tags,
    robots:      { index: true, follow: true },
    alternates:  { canonical },
    openGraph: {
      title:       meta.title,
      description: meta.description,
      url:         canonical,
      siteName:    'BhaavBrief',
      type:        'article',
      publishedTime: meta.date,
      tags:        meta.tags,
      images:      meta.coverImage ? [{ url: meta.coverImage }] : undefined,
    },
    twitter: {
      card:        'summary',
      title:       meta.title,
      description: meta.description,
    },
  }
}

// Splits the raw MDX source into a free "teaser" and a Pro-only "rest" —
// at block boundaries (blank lines), never mid-syntax — so both halves
// stay valid MDX and render through the same <MDXRemote> pipeline as the
// full Pro article (real headings, bold, italics), instead of the teaser
// being flattened to plain text. Previously getTeaserWords() stripped all
// markdown to a single <p> before the word-count cut, which is why the
// free view looked structurally different from the Pro view of the same
// article — same content, but one properly formatted and one not.
// Deliberately generic — shape of an article section, none of its content.
function LockedArticlePreview() {
  const line = (w: string) => (
    <div style={{ height: 10, width: w, background: 'var(--ink-4)', borderRadius: 4, marginBottom: 10 }} />
  )
  return (
    <div style={{ minHeight: 260, paddingTop: 8 }}>
      <div style={{ height: 14, width: '45%', background: 'var(--ink-3)', borderRadius: 4, marginBottom: 16 }} />
      {line('96%')}{line('92%')}{line('98%')}{line('71%')}
      <div style={{ height: 14, width: '38%', background: 'var(--ink-3)', borderRadius: 4, margin: '22px 0 16px' }} />
      {line('94%')}{line('97%')}{line('88%')}{line('64%')}
    </div>
  )
}

function splitMDXTeaser(content: string, wordLimit = 300): { teaser: string; rest: string } {
  const blocks = content.trim().split(/\n{2,}/)
  let wordCount = 0
  let cut = blocks.length
  for (let i = 0; i < blocks.length; i++) {
    wordCount += blocks[i].split(/\s+/).filter(Boolean).length
    if (wordCount >= wordLimit) { cut = i + 1; break }
  }
  return {
    teaser: blocks.slice(0, cut).join('\n\n'),
    rest:   blocks.slice(cut).join('\n\n'),
  }
}

export default async function ResearchSlugPage({ params }: Props) {
  const { slug } = await params
  const article = getResearchBySlug(slug)
  if (!article) notFound()

  const { meta, content } = article
  const { userId } = await auth()
  const isPro = await isProUser(userId)

  const articleUrl = `https://bhaavbrief.in/research/${slug}`

  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type':       'NewsArticle',
        headline:      meta.title,
        description:   meta.description,
        datePublished: meta.date,
        dateModified:  meta.correctedAt ?? meta.date,
        url:           articleUrl,
        isAccessibleForFree: false,
        hasPart: {
          '@type':              'WebPageElement',
          isAccessibleForFree: false,
          cssSelector:         '.pro-content',
        },
        mainEntityOfPage: { '@type': 'WebPage', '@id': articleUrl },
        author:    [{ '@type': 'Person', name: 'Prabal' }],
        publisher: {
          '@type': 'Organization',
          name:    'BhaavBrief',
          url:     'https://bhaavbrief.in',
          logo:    { '@type': 'ImageObject', url: 'https://bhaavbrief.in/logo.png', width: 200, height: 60 },
        },
        keywords: meta.tags.join(', '),
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home',     item: 'https://bhaavbrief.in' },
          { '@type': 'ListItem', position: 2, name: 'Research', item: 'https://bhaavbrief.in/research' },
          { '@type': 'ListItem', position: 3, name: meta.title, item: articleUrl },
        ],
      },
    ],
  }

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(schema) }}
      />

      <article style={{ maxWidth: 720, margin: '0 auto', padding: '1.5rem 1rem', fontFamily: 'var(--font-sans)' }}>
        {/* Breadcrumb */}
        <div style={{ fontSize: '0.75rem', color: 'var(--ink-3)', marginBottom: '1.25rem', display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
          <Link href="/" style={{ color: 'inherit', textDecoration: 'none' }}>Home</Link>
          <span>›</span>
          <Link href="/news" style={{ color: 'inherit', textDecoration: 'none' }}>Feed</Link>
          <span>›</span>
          <span>{meta.commodities.length > 0 ? meta.commodities[0].charAt(0).toUpperCase() + meta.commodities[0].slice(1) : 'Macro'}</span>
        </div>

        {/* Header */}
        <header style={{ marginBottom: '1.5rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.6rem', flexWrap: 'wrap' }}>
            <span style={{ fontFamily: 'var(--font-sans)', fontSize: '0.65rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', background: 'var(--ink)', color: '#fff', padding: '2px 7px', borderRadius: 99 }}>
              Pro Research
            </span>
            <span style={{ fontSize: '0.75rem', color: 'var(--ink-3)' }}>{meta.displayDate}</span>
            {meta.commodities.length > 0 && (
              <span style={{ fontSize: '0.75rem', color: 'var(--ink-3)' }}>
                · {meta.commodities.map(c => c.charAt(0).toUpperCase() + c.slice(1)).join(', ')}
              </span>
            )}
            <span style={{ fontSize: '0.75rem', color: 'var(--ink-3)' }}>{meta.readingMinutes} min read</span>
          </div>
          <h1 style={{ fontFamily: 'var(--font-serif)', fontSize: '1.6rem', fontWeight: 700, color: 'var(--ink)', lineHeight: 1.25, margin: '0 0 0.6rem' }}>
            {meta.title}
          </h1>
          <p style={{ fontSize: '0.95rem', color: 'var(--ink-3)', margin: 0, lineHeight: 1.6 }}>
            {meta.description}
          </p>
        </header>

        {/* Correction notice — visible, never a silent edit (D-13), same as briefs */}
        {meta.corrected && (
          <div role="note" style={{
            marginBottom: '1.5rem', padding: '0.85rem 1rem',
            background: '#FFF6E0', border: '1px solid #F0D585', borderRadius: 4,
            fontSize: 13, color: '#8A5A00', lineHeight: 1.6,
          }}>
            <strong>
              Corrected{meta.correctedAt ? ` ${new Date(meta.correctedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })}` : ''}:
            </strong>{' '}
            {meta.correctionNote ?? 'This piece was corrected after publication.'}
          </div>
        )}

        {meta.coverImage && (
          <img src={meta.coverImage} alt="" style={{ width: '100%', aspectRatio: '16 / 7', objectFit: 'cover', borderRadius: 10, marginBottom: '1.5rem' }} />
        )}

        {isPro ? (
          <div className="pro-content" style={{ fontSize: '0.92rem', color: 'var(--ink-2)', lineHeight: 1.75 }}>
            <MDXRemote source={content} options={MDX_OPTIONS} components={MDX_COMPONENTS} />
          </div>
        ) : (
          (() => {
            const { teaser, rest } = splitMDXTeaser(content, 300)
            return (
              <>
                {/* Teaser: real MDX, same rendering as the Pro article — just
                    the first ~300 words — always server-rendered so Google
                    can index it. */}
                <div style={{ fontSize: '0.92rem', color: 'var(--ink-2)', lineHeight: 1.75, marginBottom: '1.5rem' }}>
                  <MDXRemote source={teaser} options={MDX_OPTIONS} components={MDX_COMPONENTS} />
                </div>

                {/* Paywall gate. The rest of the article is never sent to a
                    non-Pro visitor — a blurred copy of it was still readable
                    in the page source. Visitors see a generic stand-in. */}
                {rest.trim().length > 0 && (
                  <ProBlurGate
                    label="Full analysis: how to read the data, risks and what to check next"
                    preview={<LockedArticlePreview />}
                  />
                )}
              </>
            )
          })()
        )}

        {/* Footer */}
        <footer style={{ marginTop: '2rem', paddingTop: '1rem', borderTop: '1px solid var(--border)', fontSize: '0.75rem', color: 'var(--ink-3)', display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
          <span>By Prabal · BhaavBrief</span>
          {meta.displayDate && <span>{meta.displayDate}</span>}
          <Link href="/news" style={{ color: 'var(--gold)', fontWeight: 600 }}>← Back to Feed</Link>
        </footer>
      </article>
    </>
  )
}
