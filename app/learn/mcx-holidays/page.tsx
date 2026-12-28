import Link from 'next/link'
import type { Metadata } from 'next'
import { safeJsonLd } from '@/lib/seo'
import { ogImageUrl } from '@/lib/ogUrl'
import { getHolidayList, holidayCalendarStatus, todayIST } from '@/scripts/lib/holidays.js'
import { mcxCloseLabelIST } from '@/scripts/lib/mcxHours.js'
import OpenNow from './OpenNow'

// MEDIUM tier (config/revalidate.mjs): "next holiday" moves on with the date.
export const revalidate = 900

const URL = 'https://bhaavbrief.in/learn/mcx-holidays'
const TITLE = 'MCX Holiday List 2027 and 2026: Is MCX Open Today?'
const DESCRIPTION = 'MCX trading holidays for 2027 and 2026 with morning and evening session status for each date, the next holiday, and whether MCX is open right now.'

const CIRCULAR_2027 = 'https://www.mcxindia.com/docs/default-source/circulars/english/2026/december/circular-719-2026.pdf'

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: URL },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: URL,
    siteName: 'BhaavBrief',
    type: 'article',
    locale: 'en_IN',
    images: [{ url: ogImageUrl({ title: 'MCX Holiday List 2027', tags: 'Holidays,MCX India' }), width: 1200, height: 630 }],
  },
}

const BREADCRUMB = {
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://bhaavbrief.in' },
    { '@type': 'ListItem', position: 2, name: 'Learn', item: 'https://bhaavbrief.in/learn' },
    { '@type': 'ListItem', position: 3, name: 'MCX Holidays', item: URL },
  ],
}

function formatDay(date: string, weekday: 'short' | 'long' = 'short') {
  return new Intl.DateTimeFormat('en-IN', { weekday, day: 'numeric', month: weekday === 'long' ? 'long' : 'short', year: weekday === 'long' ? 'numeric' : undefined, timeZone: 'UTC' })
    .format(new Date(`${date}T00:00:00Z`))
}

const isWeekend = (date: string) => [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay())

const SESSION_WORD = { open: 'Open', closed: 'Closed', special: 'Special session' } as const

function describe(morning: string, evening: string) {
  if (morning === 'closed' && evening === 'open') return 'Morning closed; trading starts at 5:00 PM IST.'
  if (morning === 'open' && evening === 'closed') return 'Morning open; closed from 5:00 PM IST.'
  return 'Closed all day.'
}

const cell: React.CSSProperties = { padding: '10px 4px', borderBottom: '1px solid var(--border)', textAlign: 'left', verticalAlign: 'top' }
const h2: React.CSSProperties = { fontFamily: 'var(--font-serif)', fontSize: 22, fontWeight: 600, color: 'var(--ink)', margin: '32px 0 12px' }
const text: React.CSSProperties = { fontSize: 15, color: 'var(--ink-2)', lineHeight: 1.7, margin: '0 0 12px' }

type Holiday = ReturnType<typeof getHolidayList>[number]

function HolidayTable({ year, all, today }: { year: string; all: Holiday[]; today: string }) {
  const inYear = all.filter(h => h.date.startsWith(year))
  const rows = inYear.filter(h => !isWeekend(h.date) || h.evening === 'special')
  const weekend = inYear.filter(h => isWeekend(h.date) && h.evening !== 'special')

  return (
    <>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, color: 'var(--ink)' }}>
        <thead>
          <tr style={{ fontSize: 12, color: 'var(--ink-3)' }}>
            <th style={cell}>Date</th>
            <th style={cell}>Holiday</th>
            <th style={cell}>Morning</th>
            <th style={cell}>Evening</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(h => (
            <tr key={h.date} style={{ color: h.date < today ? 'var(--ink-3)' : 'var(--ink)' }}>
              <td style={{ ...cell, whiteSpace: 'nowrap' }}>{formatDay(h.date)}</td>
              <td style={cell}>{h.name}</td>
              <td style={{ ...cell, fontWeight: h.morning === 'closed' ? 700 : 400 }}>{SESSION_WORD[h.morning as keyof typeof SESSION_WORD]}</td>
              <td style={{ ...cell, fontWeight: h.evening === 'closed' ? 700 : 400 }}>{SESSION_WORD[h.evening as keyof typeof SESSION_WORD]}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {weekend.length > 0 && (
        <p style={{ fontSize: 13, color: 'var(--ink-3)', lineHeight: 1.6, marginTop: 10 }}>
          Falling on a weekend, when MCX is closed anyway: {weekend.map(h => `${h.name} (${formatDay(h.date)})`).join(', ')}.
        </p>
      )}
    </>
  )
}

export default function McxHolidaysPage() {
  const today = todayIST()
  const all = getHolidayList()
  const next = all.find(h => h.date >= today && !isWeekend(h.date))
  const winterClose = mcxCloseLabelIST('2026-12-15')
  const summerClose = mcxCloseLabelIST('2026-06-15')

  return (
    <main style={{ maxWidth: 720, margin: '0 auto', padding: '1rem 0.25rem 4rem', fontFamily: 'var(--font-sans)' }}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(BREADCRUMB) }} />

      {/* Inline, not flex: the phone touch-target rule stretches flex-item links. */}
      <nav aria-label="Breadcrumb" style={{ fontSize: 12, color: 'var(--ink-3)', marginBottom: 12 }}>
        <Link href="/" style={{ color: 'var(--ink-3)' }}>Home</Link>{' / '}
        <Link href="/learn" style={{ color: 'var(--ink-3)' }}>Learn</Link>{' / '}
        <span style={{ color: 'var(--ink)' }}>MCX Holidays</span>
      </nav>

      <h1 style={{ fontFamily: 'var(--font-serif)', fontSize: 28, fontWeight: 600, lineHeight: 1.2, color: 'var(--ink)', margin: '0 0 16px' }}>
        MCX Holiday List 2027 and 2026
      </h1>

      <OpenNow lastYear={holidayCalendarStatus().latestYear} />

      {next && (
        <p style={{ ...text, padding: '0.9rem 1.1rem', background: 'var(--surface-3)', borderRadius: 8 }}>
          <strong>Next holiday: {formatDay(next.date, 'long')}, {next.name}.</strong>{' '}
          {next.sessionsKnown ? describe(next.morning, next.evening) : 'Check the MCX circular for which session is closed.'}
        </p>
      )}

      <h2 style={h2}>MCX holidays 2027</h2>
      <HolidayTable year="2027" all={all} today={today} />
      <p style={{ ...text, marginTop: 12 }}>
        MCX will hold Muhurat trading on Diwali, 29 October 2027. It has not announced the time yet.
      </p>

      <h2 style={h2}>MCX holidays 2026</h2>
      <HolidayTable year="2026" all={all} today={today} />

      <h2 style={h2}>How MCX holidays work</h2>
      <p style={text}>
        A holiday can close either half of the day: morning (9:00 AM to 5:00 PM IST) and evening (5:00 PM to {summerClose} IST, or {winterClose} IST
        from early November to mid-March). On many festival holidays only the morning is closed and the evening trades as usual.
        Global markets keep trading through an MCX holiday, so prices can gap when MCX reopens.
      </p>
      <p style={text}>
        <Link href="/learn/mcx-trading-hours" style={{ color: 'var(--ink)' }}>MCX trading hours</Link>{' · '}
        <Link href="/calendar" style={{ color: 'var(--ink)' }}>Market event calendar</Link>
      </p>

      <p style={{ fontSize: 12, color: 'var(--ink-3)', lineHeight: 1.6, marginTop: 24 }}>
        2027 dates and sessions are from{' '}
        <a href={CIRCULAR_2027} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--ink-3)' }}>MCX circular MCX/TRD/719/2026</a>, dated 22 December 2026.
        2026 sessions were compared with the MCX holiday lists published by Upstox and ICICI Direct on 23 December 2026.
        Exchanges can add or change holidays at short notice, so confirm with the{' '}
        <a href="https://www.mcxindia.com/market-operations/trading-survelliance/trading-holidays" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--ink-3)' }}>MCX holiday calendar</a>.
      </p>
    </main>
  )
}
