import { dispatchWorkflow } from '@/lib/githubDispatch'

// THE trigger for the evening MCX close brief, on the one clock that is on
// time: vercel.json fires this at 15:35 UTC (21:05 IST, Mon-Fri), after the
// owner's morning Kite login and well inside the token's life.
//
// Why a new trigger: evening-close-brief.yml's own 9:00 PM schedule, and the
// keepalive dispatch that arrives in the same burst, run hours late. Late runs
// land after Kite's token has expired or outside the 21:00-06:00 IST window, so
// the close often did not publish at all.
//
// PHASE 3 (dry run): this dispatches close-dryrun.yml, which drafts and gates a
// close with the unchanged generator and gate and publishes NOTHING (read-only
// token, no commit step). Phase 4, once the dry-run reports justify it, changes
// CLOSE_WORKFLOW to 'evening-close-brief.yml' and adds the check-before-act
// that /api/cron/brief-check has for the morning brief. The test file pins the
// current target, so going live is a deliberate edit to both.
//
// No owner alert on a failed dispatch yet: a shadow job must not email
// "ACTION REQUIRED". Add it together with the switch to the real workflow.
export const dynamic = 'force-dynamic'

const CLOSE_WORKFLOW = 'close-dryrun.yml'

export async function GET(req: Request) {
  return dispatchWorkflow(req, CLOSE_WORKFLOW, 'close')
}
