import { NextResponse } from 'next/server'
import { cronAuthorized, dispatchWorkflow } from '@/lib/githubDispatch'
import { decideBriefRecovery, readBriefState } from '@/lib/briefRecovery'
import { sendOwnerAlert } from '@/lib/ownerAlert'
import { isTradingDay, todayIST, istMinutesSinceMidnight } from '@/lib/tradingCalendar'

// The second look at the morning brief, fired by vercel.json at 04:30 UTC
// (10:00 AM IST, Mon-Fri), half an hour after /api/cron/brief. It replaces the
// native `schedule:` and keepalive/watchdog dispatches of generate-brief.yml,
// which arrived 5 to 23 hours late and sometimes produced a second edition in
// the evening (see docs/PIPELINE-CONSOLIDATION-PLAN-2026-12.md, section 7a).
//
// Check before acting (lib/briefRecovery.ts): it dispatches only on a trading
// day, only if no "Brief #N" commit has landed since 06:00 IST, and only if no
// generate-brief run is already queued or in progress. A normal day is a no-op
// and sends nothing. When it does dispatch, the owner is emailed, because a
// recovery means the 9:30 run did not publish and somebody should know why
// (most often: the morning Kite login was late or missed).
export const dynamic = 'force-dynamic'

// Do not act before 9:45 AM IST: that is after the 9:30 trigger has had time to
// finish a run with its one retry, so an early manual call cannot double up.
const EARLIEST_IST_MINUTES = 9 * 60 + 45

export async function GET(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const today = todayIST()
  if (!isTradingDay(today)) return NextResponse.json({ ok: true, skipped: 'not a trading day', date: today })
  if (istMinutesSinceMidnight() < EARLIEST_IST_MINUTES) {
    return NextResponse.json({ ok: true, skipped: 'too early', date: today })
  }

  let state = null
  let readError = ''
  const pat = process.env.GH_PAT
  if (pat) {
    try {
      state = await readBriefState(pat, today, new Date())
    } catch (e) {
      readError = e instanceof Error ? e.message : String(e)
      console.error('[cron/brief-check] could not read GitHub state:', readError)
    }
  }

  const decision = decideBriefRecovery(state)
  if (!decision.act) {
    console.log('[cron/brief-check] no action:', decision.reason)
    return NextResponse.json({ ok: true, skipped: decision.reason, date: today })
  }

  // Dispatch (GH_PAT missing is reported by dispatchWorkflow as a 500).
  const res = await dispatchWorkflow(req, 'generate-brief.yml', 'brief-check')
  const dispatched = res.ok

  const note = decision.readFailed
    ? `<p>GitHub could not be read to check first (${readError || 'GH_PAT not set'}), so it started the run anyway; the generator will do nothing if a brief already exists.</p>`
    : ''
  const alerted = await sendOwnerAlert(
    dispatched
      ? 'No morning brief by 10:00 AM: started a recovery run'
      : 'ACTION REQUIRED: no morning brief by 10:00 AM and the recovery run could not start',
    `<p>There was no morning brief for <strong>${today}</strong> by 10:00 AM IST and no generate-brief run in progress. ` +
    (dispatched
      ? `A recovery run of <code>generate-brief.yml</code> has been started.</p>`
      : `Starting <code>generate-brief.yml</code> failed (HTTP ${res.status}), so nothing is running.</p>`) +
    note +
    `<p>The usual cause is a Kite login that was late or missed: if you have not run ` +
    `<code>node scripts/kite-morning-auth.js</code> today, run it now (it starts the brief itself). ` +
    `Otherwise check the generate-brief run in GitHub Actions.</p>`,
  )
  console.error(`[cron/brief-check] recovery ${dispatched ? 'dispatched' : 'FAILED'} (status ${res.status}); owner alerted: ${alerted}`)
  return res
}
