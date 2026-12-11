/**
 * lib/niftyAlert.ts
 * The owner's hourly Nifty weekly ATM option alert, run by Vercel Cron
 * (app/api/cron/nifty-atm-alert). Emails ALERT_EMAIL_TO when the ATM call or
 * put's last completed 60-minute candle closed at least 30% above the candle
 * before it (the rule in lib/niftyAtm.ts).
 *
 * Vercel Cron delivery is best effort: no retries, and a run can be skipped or
 * doubled (e.g. during a deploy). So every candle has a main run and a backup
 * run five minutes later (see vercel.json), and Upstash records:
 *   nifty-alert:checked:{YYYY-MM-DD}:{HHMM}       — this candle was fully checked;
 *                                                   a later run for it exits early
 *   nifty-alert:sent:{YYYY-MM-DD}:{HHMM}:{CE|PE}  — this leg already alerted for this
 *                                                   candle; claimed with SET NX, so
 *                                                   two overlapping runs can't both email
 * A run that fails part-way (Kite, Redis or Brevo error) leaves no "checked"
 * marker and releases any leg it claimed but couldn't email, so the backup run
 * tries again.
 */

import { readNiftyAtm, parseKiteTime, type NiftyAtmReading, type LegReading } from './niftyAtm'

const IST_OFFSET_MS = 330 * 60_000
// 60-minute NSE candles start 09:15 IST; the 15:15 one ends at the 15:30 close.
const CANDLE_STARTS_MIN = [555, 615, 675, 735, 795, 855, 915]
const SESSION_CLOSE_MIN = 930
const KEY_TTL_SECONDS = String(7 * 24 * 3600)
export const DEFAULT_THRESHOLD_PCT = 30

export interface CandleId { date: string; hhmm: string }

function istParts(ms: number): { date: string; minute: number } {
  const ist = new Date(ms + IST_OFFSET_MS)
  return { date: ist.toISOString().slice(0, 10), minute: ist.getUTCHours() * 60 + ist.getUTCMinutes() }
}

const hhmm = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}${String(minute % 60).padStart(2, '0')}`

/** The latest candle of today's session that has finished by `now` (IST), or null before 10:15 IST. */
export function lastFinishedCandle(now: Date): CandleId | null {
  const { date, minute } = istParts(now.getTime())
  let found: number | null = null
  for (const start of CANDLE_STARTS_MIN) {
    const end = Math.min(start + 60, SESSION_CLOSE_MIN)
    if (minute >= end) found = start
  }
  return found == null ? null : { date, hhmm: hhmm(found) }
}

/** Candle id for a Kite candle start such as "2026-12-11T10:15:00+0530". */
export function candleIdOf(start: string): CandleId {
  const { date, minute } = istParts(parseKiteTime(start))
  return { date, hhmm: hhmm(minute) }
}

export const checkedKey = (c: CandleId) => `nifty-alert:checked:${c.date}:${c.hhmm}`
export const sentKey = (c: CandleId, leg: 'CE' | 'PE') => `nifty-alert:sent:${c.date}:${c.hhmm}:${leg}`

export interface AlertDeps {
  read: () => Promise<NiftyAtmReading>
  redis: (cmd: string, ...args: string[]) => Promise<unknown>
  send: (subject: string, text: string) => Promise<void>
  now: () => Date
}

export type AlertOutcome =
  | { status: 'before-first-candle' }
  | { status: 'already-checked'; candle: CandleId }
  | { status: 'checked'; candle: CandleId; alerted: ('CE' | 'PE')[]; duplicate: ('CE' | 'PE')[] }
  | { status: 'retry-later'; candle: CandleId; reason: string; alerted: ('CE' | 'PE')[] }

const fmt = (n: number | null | undefined) => (n == null ? 'n/a' : n.toLocaleString('en-IN', { maximumFractionDigits: 2 }))

export function buildEmail(reading: NiftyAtmReading, legs: LegReading[]): { subject: string; text: string } {
  const label = (l: LegReading) => (l.token === reading.call.token ? 'Call' : 'Put')
  const candle = legs[0]?.lastHour ? candleIdOf(legs[0].lastHour.start) : null
  const at = candle ? `${candle.hhmm.slice(0, 2)}:${candle.hhmm.slice(2)} IST candle` : 'last hour'
  const subject = `Nifty ${reading.strike} ${legs.map(label).join(' + ')} up ${legs
    .map(l => `${fmt(l.hourChangePct)}%`)
    .join(' / ')} in the ${at}`
  const lines = [
    `Nifty weekly ATM alert (${reading.expiry} expiry, strike ${reading.strike}, spot ${fmt(reading.spot)}).`,
    '',
    ...legs.map(l =>
      `${label(l)} ${l.tradingsymbol}: closed ${fmt(l.lastHour?.close)} in the ${at}, ` +
      `${fmt(l.hourChangePct)}% above the previous hour's close of ${fmt(l.prevHour?.close)}. ` +
      `Last price ${fmt(l.ltp)}.`),
    '',
    `Rule: a leg's last completed hourly close is at least ${reading.thresholdPct}% above the hour before.`,
    `Data from Kite Connect, read ${reading.asOf}. Private alert for the BhaavBrief owner only.`,
  ]
  return { subject, text: lines.join('\n') }
}

export async function runNiftyAlert(deps: AlertDeps): Promise<AlertOutcome> {
  const expected = lastFinishedCandle(deps.now())
  if (!expected) return { status: 'before-first-candle' }

  if (await deps.redis('GET', checkedKey(expected))) {
    return { status: 'already-checked', candle: expected }
  }

  const reading = await deps.read()

  // Kite may not have published the newest hour yet at :17. Then the reading's
  // last completed candle is the one before; alert on what we have (per-leg
  // keys stop a repeat) but leave "checked" unset so the backup run looks again.
  const readCandle = reading.call.lastHour ? candleIdOf(reading.call.lastHour.start) : null
  const freshAny = reading.call.lastHourFresh || reading.put.lastHourFresh
  const caughtUp = !freshAny || (readCandle?.date === expected.date && readCandle?.hhmm === expected.hhmm)

  const signalled = [reading.call, reading.put].filter(l => l.signal && l.lastHour)
  const claimed: LegReading[] = []
  const duplicate: ('CE' | 'PE')[] = []
  for (const leg of signalled) {
    const side = leg.token === reading.call.token ? 'CE' : 'PE'
    const key = sentKey(candleIdOf(leg.lastHour!.start), side)
    const ok = await deps.redis('SET', key, deps.now().toISOString(), 'NX', 'EX', KEY_TTL_SECONDS)
    if (ok === 'OK') claimed.push(leg)
    else duplicate.push(side)
  }
  const sides = (legs: LegReading[]) => legs.map(l => (l.token === reading.call.token ? 'CE' : 'PE') as 'CE' | 'PE')

  if (claimed.length) {
    const { subject, text } = buildEmail(reading, claimed)
    try {
      await deps.send(subject, text)
    } catch (err) {
      // Release the claims so the backup run can send it.
      for (const leg of claimed) {
        const side = leg.token === reading.call.token ? 'CE' : 'PE'
        await deps.redis('DEL', sentKey(candleIdOf(leg.lastHour!.start), side)).catch(() => undefined)
      }
      throw err
    }
  }

  if (!caughtUp) {
    return { status: 'retry-later', candle: expected, reason: 'newest hourly candle not published yet', alerted: sides(claimed) }
  }
  await deps.redis('SET', checkedKey(expected), deps.now().toISOString(), 'EX', KEY_TTL_SECONDS)
  return { status: 'checked', candle: expected, alerted: sides(claimed), duplicate }
}

// ── Production wiring ─────────────────────────────────────────────────────────

export function alertRecipients(): string[] {
  return (process.env.ALERT_EMAIL_TO ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(s => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s))
}

export async function sendBrevoText(to: string[], subject: string, text: string): Promise<void> {
  const key = process.env.BREVO_API_KEY
  if (!key) throw new Error('BREVO_API_KEY is not configured')
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sender: { name: 'BhaavBrief Alerts', email: process.env.SENDER_EMAIL ?? 'brief@bhaavbrief.in' },
      to: to.map(email => ({ email })),
      subject,
      textContent: text,
    }),
    signal: AbortSignal.timeout(10000),
  })
  if (!res.ok) throw new Error(`Brevo send failed: ${res.status}`)
}

export function productionReader(apiKey: string, accessToken: string, thresholdPct = DEFAULT_THRESHOLD_PCT) {
  return () => readNiftyAtm({ apiKey, accessToken, thresholdPct })
}
