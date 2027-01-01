import { NextResponse } from 'next/server'
import { redisCommand } from '@/lib/redis'
import { runNiftyAlert, alertRecipients, sendBrevoText, productionReader } from '@/lib/niftyAlert'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

// GET /api/cron/nifty-atm-alert — Vercel Cron only (see vercel.json).
// Main run a few minutes after each 60-minute NSE candle closes, plus a backup
// run five minutes later, Mon–Fri. Emails ALERT_EMAIL_TO when the Nifty weekly
// ATM call or put's last hour closed >= 30% above the hour before. Dedup and
// retry rules live in lib/niftyAlert.ts. Manual reads use the separate
// /api/kite/nifty-atm route (NIFTY_ALERT_SECRET); this one takes CRON_SECRET,
// which Vercel sends as `Authorization: Bearer <CRON_SECRET>`.

const NO_STORE = { 'Cache-Control': 'private, no-store, max-age=0' }

export async function GET(req: Request): Promise<NextResponse> {
  const auth = req.headers.get('authorization')
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    console.error('[cron/nifty-atm-alert] Unauthorized —', process.env.CRON_SECRET ? 'bearer token mismatch' : 'CRON_SECRET not set')
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
  }

  const to = alertRecipients()
  const apiKey = process.env.KITE_API_KEY
  const accessToken = process.env.KITE_ACCESS_TOKEN
  const missing = [
    !to.length && 'ALERT_EMAIL_TO',
    !apiKey && 'KITE_API_KEY',
    !accessToken && 'KITE_ACCESS_TOKEN',
  ].filter(Boolean)
  if (missing.length) {
    console.error('[cron/nifty-atm-alert] not configured:', missing.join(', '))
    return NextResponse.json({ ok: false, error: `Not configured: ${missing.join(', ')}` }, { status: 503, headers: NO_STORE })
  }

  try {
    const outcome = await runNiftyAlert({
      read: productionReader(apiKey!, accessToken!),
      redis: redisCommand,
      send: (subject, text) => sendBrevoText(to, subject, text),
      now: () => new Date(),
    })
    console.log('[cron/nifty-atm-alert]', JSON.stringify(outcome))
    return NextResponse.json({ ok: true, ...outcome }, { headers: NO_STORE })
  } catch (err) {
    const message = (err as Error)?.message ?? String(err)
    console.error('[cron/nifty-atm-alert] failed:', message)
    return NextResponse.json({ ok: false, error: message }, { status: 500, headers: NO_STORE })
  }
}
