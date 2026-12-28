import { getSnapshotWindow } from './oiHistory'

export interface PCRPoint {
  date: string
  pcr: number
}

// Reads the same oi-snap:{instrument}:{date} keys the OI Buildup chart uses
// (app/api/cron/oi-snapshot/route.ts), pulling the `pcr` field persisted
// there — the same full-chain total-PE-OI/total-CE-OI figure lib/options.ts
// computes live, so this trend never disagrees with the live PCR number
// shown elsewhere on the same page. Snapshots taken before that field
// existed are skipped (real gap, never backfilled/estimated).
export async function getPCRHistory(instrument: string): Promise<PCRPoint[]> {
  const history: PCRPoint[] = []
  for (const { date, raw } of await getSnapshotWindow(instrument)) {
    if (!raw) continue
    try {
      const parsed = JSON.parse(raw) as { pcr?: number }
      if (typeof parsed.pcr === 'number') history.push({ date, pcr: parsed.pcr })
    } catch {
      // skip malformed entries
    }
  }

  history.sort((a, b) => a.date.localeCompare(b.date))
  return history
}
