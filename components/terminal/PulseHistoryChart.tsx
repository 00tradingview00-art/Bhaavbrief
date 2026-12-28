'use client'

import { useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { PulsePoint } from '@/lib/pulseHistory'
import { sessionLabel } from '@/lib/sessionLabel'

const MIN_POINTS = 5

// Uncolored on purpose: on this page green and red mean good and bad, and a
// higher or lower reading here is neither. Missing days are left as breaks.
export default function PulseHistoryChart({ name, points, unit = '', decimals }: {
  name: string; points: PulsePoint[]; unit?: string; decimals: number
}) {
  const [active, setActive] = useState<number | null>(null)
  if (points.length < MIN_POINTS) {
    return <div style={{ marginTop: 'auto', fontSize: 11, color: 'var(--ink-3)' }}>Past readings are unavailable right now.</div>
  }

  const values = points.map(p => p.value)
  const min = Math.min(...values), max = Math.max(...values)
  const times = points.map(p => Date.parse(p.date))
  const x = (i: number) => (times[i] - times[0]) / (times[times.length - 1] - times[0]) * 100
  const y = (i: number) => max === min ? 50 : 6 + (max - values[i]) / (max - min) * 88
  const path = points.map((p, i) => `${i === 0 || p.gapBefore ? 'M' : 'L'}${x(i).toFixed(2)},${y(i).toFixed(2)}h0`).join('')
  const show = (v: number) => `${v.toFixed(decimals)}${unit}`
  const last = points.length - 1
  const range = `${sessionLabel(points[0].date)} to ${sessionLabel(points[last].date)}`
  const summary = `${range}: low ${show(min)}, high ${show(max)}`

  function pick(e: PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    const at = (e.clientX - box.left) / box.width * 100
    setActive(points.reduce((best, _, i) => Math.abs(x(i) - at) < Math.abs(x(best) - at) ? i : best, 0))
  }
  function step(e: KeyboardEvent) {
    const by = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    if (!by) return
    e.preventDefault()
    setActive(i => Math.min(last, Math.max(0, (i ?? last) + by)))
  }

  const current = active === null ? null : points[Math.min(active, last)]
  return (
    <div style={{ marginTop: 'auto' }}>
      <div
        role="slider" tabIndex={0} aria-label={`${name} history, ${summary}`}
        aria-valuemin={0} aria-valuemax={last} aria-valuenow={active ?? last}
        aria-valuetext={`${sessionLabel((current ?? points[last]).date)}: ${show((current ?? points[last]).value)}`}
        onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setActive(null)}
        onKeyDown={step} onBlur={() => setActive(null)}
        style={{ position: 'relative', height: 48, touchAction: 'pan-y', cursor: 'crosshair' }}
      >
        <svg width="100%" height="48" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" style={{ display: 'block', overflow: 'visible' }}>
          <path d={path} fill="none" stroke="var(--ink-3)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
        {active !== null && current && <>
          <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${x(active)}%`, width: 1, background: 'var(--border)' }} />
          <div style={{ position: 'absolute', left: `${x(active)}%`, top: `${y(active)}%`, width: 8, height: 8, margin: '-4px 0 0 -4px', borderRadius: '50%', background: 'var(--ink)', boxShadow: '0 0 0 2px var(--surface)' }} />
        </>}
      </div>
      <div style={{ marginTop: 6, fontSize: 11, color: 'var(--ink-3)', fontVariantNumeric: 'tabular-nums' }}>
        {current ? <strong style={{ color: 'var(--ink)', fontWeight: 600 }}>{sessionLabel(current.date)}: {show(current.value)}</strong> : summary}
      </div>
    </div>
  )
}
