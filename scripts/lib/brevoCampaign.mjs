/**
 * scripts/lib/brevoCampaign.mjs — create and send one Brevo campaign, once.
 *
 * On 24 Dec 2026 Brevo answered the create call with an HTML page instead of
 * JSON. The sender parsed it blindly, crashed, and that day's email never went
 * out. A bad reply is now retried.
 *
 * A bad reply does not say whether Brevo acted on the request, so every retry
 * first looks the campaign up again: an already-sent one is never re-sent, and
 * an already-created one is never created twice.
 */

const BREVO_API = 'https://api.brevo.com/v3'
const RETRY_DELAYS_MS = [15_000, 45_000, 120_000]
const REQUEST_TIMEOUT_MS = 30_000
const DONE_STATUSES = new Set(['sent', 'queued', 'in_process'])

/** Worth retrying: network error, timeout, 429, 5xx, or a reply that isn't JSON. */
class TransientError extends Error {}

async function request({ fetchImpl, apiKey }, method, path, body) {
  let status, ok, text
  try {
    const res = await fetchImpl(`${BREVO_API}${path}`, {
      method,
      headers: { 'api-key': apiKey, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    ;({ status, ok } = res)
    text = await res.text()
  } catch (err) {
    throw new TransientError(`${method} ${path.split('?')[0]}: ${err.message}`)
  }

  const label = `${method} ${path.split('?')[0]} returned HTTP ${status}`
  let data = null
  if (text.trim()) {
    try { data = JSON.parse(text) } catch {
      throw new TransientError(`${label} with a reply that is not JSON`)
    }
  }
  if (ok) return data
  const message = `${label}: ${JSON.stringify(data)}`
  throw status === 429 || status >= 500 ? new TransientError(message) : new Error(message)
}

/**
 * @returns {Promise<number>} the campaign ID
 * @throws when Brevo rejects the request, or every attempt gets a bad reply
 */
export async function sendCampaignOnce(campaign, {
  apiKey,
  fetchImpl = fetch,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  log = console.log,
  retryDelaysMs = RETRY_DELAYS_MS,
}) {
  const ctx = { fetchImpl, apiKey }
  let knownId = null
  let createAttempted = false

  async function findCampaign() {
    if (knownId != null) return request(ctx, 'GET', `/emailCampaigns/${knownId}`)
    try {
      const data = await request(ctx, 'GET', '/emailCampaigns?limit=50&sort=desc')
      return data?.campaigns?.find(c => c.name === campaign.name) ?? null
    } catch (err) {
      // A flat refusal of the lookup is no reason to skip the day's email, unless
      // an earlier create may have worked: then going on could send it twice.
      if (err instanceof TransientError || createAttempted) throw err
      log(`Could not check for an existing campaign (${err.message}) — continuing`)
      return null
    }
  }

  async function attempt() {
    const existing = await findCampaign()
    if (existing && DONE_STATUSES.has(existing.status)) {
      log(`Campaign already sent/queued (ID ${existing.id}, status: ${existing.status}) — skipping`)
      return existing.id
    }
    if (existing) {
      knownId = existing.id
      log(`Unsent campaign found (ID ${knownId}) — sending now`)
    } else {
      createAttempted = true
      const created = await request(ctx, 'POST', '/emailCampaigns', campaign)
      if (created?.id == null) throw new TransientError('POST /emailCampaigns returned no campaign ID')
      knownId = created.id
      log(`Campaign created: ID ${knownId}`)
    }
    await request(ctx, 'POST', `/emailCampaigns/${knownId}/sendNow`)
    log(`Newsletter sent — Campaign ID: ${knownId}`)
    return knownId
  }

  for (let i = 0; ; i++) {
    try {
      return await attempt()
    } catch (err) {
      if (!(err instanceof TransientError) || i >= retryDelaysMs.length) throw err
      log(`Brevo attempt ${i + 1} failed (${err.message}) — retrying in ${retryDelaysMs[i] / 1000}s`)
      await sleep(retryDelaysMs[i])
    }
  }
}
