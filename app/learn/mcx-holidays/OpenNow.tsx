'use client'

import { useEffect, useState } from 'react'

interface Status { marketOpen: boolean; holidayNote?: string | null }

/**
 * Today's open/closed state, taken from the same server check the ticker uses
 * (scripts/lib/mcxSession.js via /api/prices), so the page never re-derives it.
 * `lastYear` is the latest year the calendar covers: past it, holidays are
 * unknown and an "open" answer could be wrong.
 */
export default function OpenNow({ lastYear }: { lastYear: number | null }) {
  const [status, setStatus] = useState<Status | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    fetch('/api/prices', { signal: AbortSignal.timeout(10000) })
      .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json() })
      .then(setStatus)
      .catch(() => setFailed(true))
  }, [])

  const istYear = new Date(Date.now() + 5.5 * 3600000).getUTCFullYear()
  let headline = 'Checking whether MCX is open…'
  let detail: string | null = null

  if (failed) {
    headline = 'Could not check the market status'
    detail = 'Use the table below, or check the MCX website.'
  } else if (status && lastYear !== null && istYear > lastYear) {
    headline = `The ${istYear} holiday calendar is not loaded yet`
    detail = 'Check the MCX circular before relying on a date this year.'
  } else if (status) {
    headline = status.marketOpen ? 'MCX is open now' : 'MCX is closed now'
    detail = status.holidayNote ? `Today: ${status.holidayNote}` : null
  }

  return (
    <div role="status" style={{ border: '1px solid var(--border)', borderLeft: `3px solid ${status?.marketOpen ? 'var(--up)' : 'var(--border-2)'}`, borderRadius: 8, padding: '1rem 1.1rem', background: 'var(--surface)', marginBottom: 16 }}>
      <p style={{ margin: 0, fontSize: 18, fontWeight: 700, color: 'var(--ink)' }}>{headline}</p>
      {detail && <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.5 }}>{detail}</p>}
    </div>
  )
}
