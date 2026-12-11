/**
 * lib/niftyAtm.ts
 * Private data feed for the owner's Nifty weekly ATM option alert.
 *
 * Reads, through the same Kite Connect session the site already uses
 * (KITE_API_KEY / KITE_ACCESS_TOKEN):
 *   - the NIFTY 50 spot level,
 *   - the nearest Nifty options expiry and its at-the-money strike,
 *   - last traded price of that strike's call and put,
 *   - their recent 60-minute candles, to compare the last completed hour's
 *     close against the hour before it.
 *
 * Kite Connect data may not be redistributed publicly, so the only consumer is
 * app/api/kite/nifty-atm (bearer-secret protected, never cached). Nothing on
 * the public site reads this module.
 *
 * Self-contained on purpose: it does not change lib/kite.ts (MCX-only), and
 * KiteClient.getHistorical() can't be reused because it truncates candle
 * timestamps to the date, which hourly candles need.
 */

const KITE_BASE = 'https://api.kite.trade'
const KITE_V = '3'

/** Kite instrument token for the NSE "NIFTY 50" index. */
export const NIFTY_SPOT_TOKEN = 256265

const IST_OFFSET_MS = 330 * 60_000
const SESSION_CLOSE_IST_MIN = 15 * 60 + 30 // NSE F&O closes 15:30 IST

// ── Types ─────────────────────────────────────────────────────────────────────

export interface NiftyOption {
  token: number
  tradingsymbol: string
  expiry: string // YYYY-MM-DD
  strike: number
  type: 'CE' | 'PE'
  lotSize: number
}

export interface HourCandle {
  start: string // ISO timestamp with +05:30 offset, as Kite returns it
  open: number
  high: number
  low: number
  close: number
  volume: number
  complete: boolean
}

export interface LegReading {
  tradingsymbol: string
  token: number
  ltp: number | null
  /** Last fully completed 60-minute candle. */
  lastHour: HourCandle | null
  /** The completed candle before lastHour (may be the previous session's last candle). */
  prevHour: HourCandle | null
  /** % change of lastHour.close over prevHour.close. */
  hourChangePct: number | null
  /** % change of the live price over lastHour.close (move inside the running hour). */
  liveChangePct: number | null
  /** lastHour finished within the last 75 minutes, i.e. it's today's latest hour, not a stale one. */
  lastHourFresh: boolean
  /** hourChangePct >= threshold and lastHourFresh. */
  signal: boolean
  recentCandles: HourCandle[]
}

// ── Pure helpers (unit-tested) ─────────────────────────────────────────────────

/** YYYY-MM-DD for the IST calendar day of `now`. */
export function istDate(now: Date): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10)
}

/**
 * Parse Kite's NFO instruments CSV, keeping only NIFTY index options
 * (name exactly "NIFTY", so BANKNIFTY / FINNIFTY / NIFTYNXT50 are excluded).
 */
export function parseNiftyOptions(csv: string): NiftyOption[] {
  const lines = csv.replace(/\r/g, '').split('\n').filter(Boolean)
  if (lines.length < 2) return []
  const header = lines[0].split(',').map(h => h.trim())
  const col = (name: string) => header.indexOf(name)
  const iToken = col('instrument_token')
  const iSym = col('tradingsymbol')
  const iName = col('name')
  const iExpiry = col('expiry')
  const iStrike = col('strike')
  const iLot = col('lot_size')
  const iType = col('instrument_type')
  if ([iToken, iSym, iName, iExpiry, iStrike, iType].some(i => i < 0)) return []

  const clean = (s: string | undefined) => (s ?? '').trim().replace(/^"|"$/g, '')
  const out: NiftyOption[] = []
  for (const line of lines.slice(1)) {
    // Cheap pre-filter before splitting: the NFO file has tens of thousands of rows.
    if (!line.includes('NIFTY')) continue
    const cols = line.split(',')
    if (clean(cols[iName]) !== 'NIFTY') continue
    const type = clean(cols[iType])
    if (type !== 'CE' && type !== 'PE') continue
    const token = parseInt(clean(cols[iToken]), 10)
    const strike = parseFloat(clean(cols[iStrike]))
    const expiry = clean(cols[iExpiry])
    if (!token || !strike || !expiry) continue
    out.push({
      token,
      tradingsymbol: clean(cols[iSym]),
      expiry,
      strike,
      type,
      lotSize: iLot >= 0 ? parseInt(clean(cols[iLot]), 10) || 0 : 0,
    })
  }
  return out
}

/** Nearest expiry on or after today (IST). This is the current weekly expiry. */
export function pickNearestExpiry(options: NiftyOption[], now: Date): string | null {
  const today = istDate(now)
  const expiries = [...new Set(options.map(o => o.expiry))].filter(e => e >= today).sort()
  return expiries[0] ?? null
}

/** Strike closest to spot among strikes that have both a CE and a PE for this expiry (ties go to the lower strike). */
export function pickAtm(
  options: NiftyOption[],
  expiry: string,
  spot: number,
): { strike: number; ce: NiftyOption; pe: NiftyOption } | null {
  const byStrike = new Map<number, { ce?: NiftyOption; pe?: NiftyOption }>()
  for (const o of options) {
    if (o.expiry !== expiry) continue
    const slot = byStrike.get(o.strike) ?? {}
    if (o.type === 'CE') slot.ce = o
    else slot.pe = o
    byStrike.set(o.strike, slot)
  }
  let best: { strike: number; ce: NiftyOption; pe: NiftyOption } | null = null
  for (const [strike, { ce, pe }] of byStrike) {
    if (!ce || !pe) continue
    if (
      !best ||
      Math.abs(strike - spot) < Math.abs(best.strike - spot) ||
      (Math.abs(strike - spot) === Math.abs(best.strike - spot) && strike < best.strike)
    ) {
      best = { strike, ce, pe }
    }
  }
  return best
}

/** Kite returns "+0530"; normalise to "+05:30" so Date.parse is reliable everywhere. */
export function parseKiteTime(ts: string): number {
  return Date.parse(ts.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'))
}

/** End of a 60-minute candle: start + 60 min, capped at the 15:30 IST session close. */
export function candleEnd(startMs: number): number {
  const ist = new Date(startMs + IST_OFFSET_MS)
  const minuteOfDay = ist.getUTCHours() * 60 + ist.getUTCMinutes()
  const untilClose = Math.max(0, SESSION_CLOSE_IST_MIN - minuteOfDay)
  return startMs + Math.min(60, untilClose || 60) * 60_000
}

export function pctChange(from: number | null | undefined, to: number | null | undefined): number | null {
  if (from == null || to == null || !Number.isFinite(from) || !Number.isFinite(to) || from <= 0) return null
  return Math.round(((to - from) / from) * 10000) / 100
}

export function analyseLeg(
  opt: { tradingsymbol: string; token: number },
  ltp: number | null,
  candles: HourCandle[],
  now: Date,
  thresholdPct: number,
): LegReading {
  const completed = candles.filter(c => c.complete)
  const lastHour = completed[completed.length - 1] ?? null
  const prevHour = completed[completed.length - 2] ?? null
  const hourChangePct = pctChange(prevHour?.close, lastHour?.close)
  const liveChangePct = pctChange(lastHour?.close, ltp)
  const lastHourFresh = lastHour
    ? now.getTime() - candleEnd(parseKiteTime(lastHour.start)) <= 75 * 60_000
    : false
  return {
    tradingsymbol: opt.tradingsymbol,
    token: opt.token,
    ltp,
    lastHour,
    prevHour,
    hourChangePct,
    liveChangePct,
    lastHourFresh,
    signal: hourChangePct != null && lastHourFresh && hourChangePct >= thresholdPct,
    recentCandles: candles.slice(-8),
  }
}

// ── Kite I/O ──────────────────────────────────────────────────────────────────

function kiteHeaders(apiKey: string, accessToken: string) {
  return { 'X-Kite-Version': KITE_V, Authorization: `token ${apiKey}:${accessToken}` }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

let cachedNifty: NiftyOption[] | null = null
let cachedNiftyAt = 0
const INSTRUMENTS_TTL_MS = 3600_000

async function getNiftyOptions(apiKey: string, accessToken: string): Promise<NiftyOption[]> {
  if (cachedNifty && Date.now() - cachedNiftyAt < INSTRUMENTS_TTL_MS) return cachedNifty
  const res = await fetch(`${KITE_BASE}/instruments/NFO`, {
    headers: kiteHeaders(apiKey, accessToken),
    signal: AbortSignal.timeout(20000),
  })
  if (!res.ok) throw new Error(`Kite NFO instruments: ${res.status}`)
  const parsed = parseNiftyOptions(await res.text())
  if (!parsed.length) throw new Error('No NIFTY options found in the NFO instrument list')
  cachedNifty = parsed
  cachedNiftyAt = Date.now()
  return parsed
}

/** /quote/ltp, retried once after a short wait on 429 (Kite allows ~1 quote call per second per key, shared with the site). */
async function getLtp(apiKey: string, accessToken: string, tokens: number[]): Promise<Map<number, number>> {
  const url = `${KITE_BASE}/quote/ltp?${tokens.map(t => `i=${t}`).join('&')}`
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, { headers: kiteHeaders(apiKey, accessToken), signal: AbortSignal.timeout(8000) })
    if (res.status === 429 && attempt === 0) { await sleep(1200); continue }
    if (res.status === 403) throw new Error('Kite access token expired or invalid')
    if (!res.ok) throw new Error(`Kite LTP: ${res.status}`)
    const data = await res.json()
    if (data.status !== 'success') throw new Error(data.message ?? 'Kite LTP failed')
    const out = new Map<number, number>()
    for (const v of Object.values(data.data ?? {}) as { instrument_token?: number; last_price?: number }[]) {
      if (typeof v?.instrument_token === 'number' && typeof v?.last_price === 'number') {
        out.set(v.instrument_token, v.last_price)
      }
    }
    return out
  }
  throw new Error('Kite LTP: rate limited')
}

async function getHourCandles(apiKey: string, accessToken: string, token: number, now: Date): Promise<HourCandle[]> {
  const to = istDate(now)
  const from = istDate(new Date(now.getTime() - 6 * 86400_000)) // covers a long weekend
  const url = `${KITE_BASE}/instruments/historical/${token}/60minute?from=${from}&to=${to}`
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, { headers: kiteHeaders(apiKey, accessToken), signal: AbortSignal.timeout(10000) })
    if (res.status === 429 && attempt === 0) { await sleep(1200); continue }
    if (res.status === 403) throw new Error('Kite historical: access denied (token or historical-data entitlement)')
    if (!res.ok) throw new Error(`Kite historical: ${res.status}`)
    const data = await res.json()
    if (data.status !== 'success') throw new Error(data.message ?? 'Kite historical failed')
    const rows = (data.data?.candles ?? []) as [string, number, number, number, number, number][]
    return rows.map(([start, open, high, low, close, volume]) => ({
      start, open, high, low, close, volume,
      complete: now.getTime() >= candleEnd(parseKiteTime(start)),
    }))
  }
  throw new Error('Kite historical: rate limited')
}

export interface NiftyAtmReading {
  asOf: string
  spot: number
  expiry: string
  strike: number
  lotSize: number
  thresholdPct: number
  call: LegReading
  put: LegReading
  signal: boolean
  errors: string[]
}

export async function readNiftyAtm(opts: {
  apiKey: string
  accessToken: string
  thresholdPct: number
  now?: Date
}): Promise<NiftyAtmReading> {
  const { apiKey, accessToken, thresholdPct } = opts
  const now = opts.now ?? new Date()

  const options = await getNiftyOptions(apiKey, accessToken)
  const expiry = pickNearestExpiry(options, now)
  if (!expiry) throw new Error('No current NIFTY expiry found')

  const spotMap = await getLtp(apiKey, accessToken, [NIFTY_SPOT_TOKEN])
  const spot = spotMap.get(NIFTY_SPOT_TOKEN)
  if (!spot) throw new Error('NIFTY 50 spot price unavailable')

  const atm = pickAtm(options, expiry, spot)
  if (!atm) throw new Error(`No strike with both a call and a put for ${expiry}`)

  const errors: string[] = []
  await sleep(1100) // keep to Kite's quote rate limit between the two quote calls
  let ltps = new Map<number, number>()
  try {
    ltps = await getLtp(apiKey, accessToken, [atm.ce.token, atm.pe.token])
  } catch (err) {
    errors.push(`ltp: ${(err as Error).message}`)
  }

  const candlesFor = async (o: NiftyOption) => {
    try {
      return await getHourCandles(apiKey, accessToken, o.token, now)
    } catch (err) {
      errors.push(`${o.type} candles: ${(err as Error).message}`)
      return []
    }
  }
  const ceCandles = await candlesFor(atm.ce)
  await sleep(400) // historical API allows ~3 requests per second
  const peCandles = await candlesFor(atm.pe)

  const call = analyseLeg(atm.ce, ltps.get(atm.ce.token) ?? null, ceCandles, now, thresholdPct)
  const put = analyseLeg(atm.pe, ltps.get(atm.pe.token) ?? null, peCandles, now, thresholdPct)

  return {
    asOf: now.toISOString(),
    spot,
    expiry,
    strike: atm.strike,
    lotSize: atm.ce.lotSize,
    thresholdPct,
    call,
    put,
    signal: call.signal || put.signal,
    errors,
  }
}
