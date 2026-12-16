// One-line operational alerts to the site owner, sent through Brevo's
// transactional API. For the Vercel-side scheduling routes (app/api/cron/*)
// that previously had no way to tell anyone they had failed: their only
// output was a 5xx in the Vercel logs.
//
// The recipient is read from OWNER_ALERT_EMAIL, deliberately NOT hard-coded:
// this repo is public. Until that variable is set in the Vercel project, an
// alert is logged and `false` is returned, so a caller can report
// "alerted: false" instead of pretending someone was told.
//
// Never throws: an alerting problem must not turn a successful cron run into
// a failed one, or hide the original failure behind a new one.

const BREVO_API = 'https://api.brevo.com/v3'

export async function sendOwnerAlert(subject: string, bodyHtml: string): Promise<boolean> {
  const apiKey = process.env.BREVO_API_KEY
  const to     = process.env.OWNER_ALERT_EMAIL
  const from   = process.env.SENDER_EMAIL ?? 'brief@bhaavbrief.in'

  if (!apiKey || !to) {
    console.error(
      `[ownerAlert] not sent (${!apiKey ? 'BREVO_API_KEY' : 'OWNER_ALERT_EMAIL'} not set): ${subject}`,
    )
    return false
  }

  try {
    const res = await fetch(`${BREVO_API}/smtp/email`, {
      method: 'POST',
      headers: { 'api-key': apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sender:      { name: 'BhaavBrief Scheduler', email: from },
        to:          [{ email: to }],
        subject,
        htmlContent: bodyHtml,
      }),
    })
    if (!res.ok) {
      console.error(`[ownerAlert] Brevo rejected the alert (${res.status}): ${subject}`)
      return false
    }
    return true
  } catch (e) {
    console.error('[ownerAlert] send failed:', e instanceof Error ? e.message : e)
    return false
  }
}
