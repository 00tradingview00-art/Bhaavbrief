import fs from 'fs'
import path from 'path'
import { isTradingDay } from './tradingCalendar'

const FIELD_BY_COMMODITY: Record<string, string> = {
  gold: 'MCX_GOLD',
  silver: 'MCX_SILVER',
  crude: 'MCX_CRUDE',
  copper: 'MCX_COPPER',
  natgas: 'MCX_NATGAS',
  usdinr: 'USDINR',
}

interface DailySnapshotFile {
  instruments?: Record<string, { price?: number }>
}

export interface DailyClose { date: string; value: number }

/**
 * Reads up to `days` most recent data/history/YYYY-MM-DD.json files and
 * returns that series' dated daily closes, oldest → newest. Seeded by
 * scripts/backfill-history.mjs, kept current day-by-day by the existing
 * fetch-snapshot.mjs cron.
 */
export function getDailyCloses(series: string, days = 30): DailyClose[] {
  const field = FIELD_BY_COMMODITY[series]
  if (!field) return []

  const dir = path.join(process.cwd(), 'data/history')
  if (!fs.existsSync(dir)) return []

  // Weekend/holiday-dated files repeat the last session's prices (written by
  // runs outside a session before fetch-snapshot keyed files by session) —
  // skipping them keeps every day-over-day change a real one.
  const dateFiles = fs.readdirSync(dir)
    .filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && isTradingDay(f.slice(0, 10)))
    .sort() // ascending YYYY-MM-DD
    .slice(-days)

  const closes: DailyClose[] = []
  for (const fileName of dateFiles) {
    try {
      const raw = fs.readFileSync(path.join(dir, fileName), 'utf8')
      const data = JSON.parse(raw) as DailySnapshotFile
      const price = data.instruments?.[field]?.price
      if (typeof price === 'number' && price > 0) closes.push({ date: fileName.slice(0, 10), value: price })
    } catch {
      // skip unreadable/corrupt day file — a gap in the sparkline is better
      // than crashing the page render
    }
  }
  return closes
}

/** The same closes without dates, for components/ui/Sparkline.tsx. */
export function getSparklineCloses(commodity: string, days = 30): number[] {
  return getDailyCloses(commodity, days).map(c => c.value)
}
