import { describe, it, expect } from 'vitest'
import { splitMovesBySurprise, pairOccurrencesWithValues } from './eventSurprise.mjs'

describe('pairOccurrencesWithValues', () => {
  // EIA crude: released on Wednesday for the week that ended the Friday before.
  const released = ['2026-12-16', '2026-12-09', '2026-12-02', '2026-11-25'].map((d) => new Date(`${d}T15:30:00Z`))
  const reports = [['2026-12-11', 10], ['2026-12-04', 20], ['2026-11-27', 30], ['2026-11-20', 40]].map(([period, value]) => ({ period, value }))

  it('pairs each reaction with the report published that day', () => {
    expect(pairOccurrencesWithValues([1, 2, 3, 4], reports, released)).toEqual({ pairedValues: [10, 20, 30, 40], pairedMoves: [1, 2, 3, 4] })
  })

  it('drops the newest weeks, not the match, when the report series is behind', () => {
    expect(pairOccurrencesWithValues([1, 2, 3, 4], reports.slice(2), released)).toEqual({ pairedValues: [30, 40], pairedMoves: [3, 4] })
  })

  it('skips an occurrence with no price reaction', () => {
    expect(pairOccurrencesWithValues([1, null, 3, 4], reports, released)).toEqual({ pairedValues: [10, 30, 40], pairedMoves: [1, 3, 4] })
  })
})

describe('splitMovesBySurprise', () => {
  it('splits reaction moves by whether the release was above or below its own trailing average', () => {
    // releases: 4 above the mean(≈-2), 4 below — moves paired 1:1 by index.
    const releaseValues = [10, 8, 9, 11, -20, -18, -22, -19]
    const moves =         [3.0, 2.8, 3.1, 2.9, 0.5, 0.6, 0.4, 0.5]
    const result = splitMovesBySurprise(releaseValues, moves)
    expect(result).not.toBeNull()
    expect(result.aboveAvg?.sampleSize).toBe(4)
    expect(result.belowAvg?.sampleSize).toBe(4)
    expect(result.aboveAvg?.avgAbsMovePct).toBeCloseTo(2.95, 1)
    expect(result.belowAvg?.avgAbsMovePct).toBeCloseTo(0.5, 1)
  })

  it('returns null for a bucket smaller than minSampleSize instead of a noisy stat', () => {
    const releaseValues = [10, 10, 10, -5]
    const moves =         [1, 1, 1, 9]
    const result = splitMovesBySurprise(releaseValues, moves)
    expect(result?.aboveAvg?.sampleSize).toBe(3)
    expect(result?.belowAvg).toBeNull() // only 1 point below the average
  })

  it('returns null when inputs are empty or mismatched in length', () => {
    expect(splitMovesBySurprise([], [])).toBeNull()
    expect(splitMovesBySurprise([1, 2], [1])).toBeNull()
  })

  it('respects a custom minSampleSize', () => {
    const releaseValues = [10, -5]
    const moves = [1, 9]
    const result = splitMovesBySurprise(releaseValues, moves, 1)
    expect(result?.aboveAvg?.sampleSize).toBe(1)
    expect(result?.belowAvg?.sampleSize).toBe(1)
  })
})
