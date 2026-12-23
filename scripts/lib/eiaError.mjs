// Turns a failed EIA API response into one safe log line. A rejected key and a
// block page in front of the API can both answer 403, and the status alone does
// not tell them apart. Only the parsed error code and message are returned,
// never the raw body or the request URL, and the key is redacted in case EIA
// ever echoes it back.

const MAX_DETAIL = 200

export function describeEiaError(status, body, apiKey) {
  let detail = ''
  try {
    const err = JSON.parse(body)?.error
    detail = typeof err === 'string'
      ? err
      : [err?.code, err?.message].filter((x) => typeof x === 'string').join(': ')
  } catch {
    detail = 'non-JSON response body'
  }
  // Redact before truncating, so a cut can not leave part of a key behind.
  if (apiKey) detail = detail.split(apiKey).join('<redacted>')
  detail = detail
    .replace(/api_key=[^&\s"']+/gi, 'api_key=<redacted>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_DETAIL)
  return detail ? `HTTP ${status} (${detail})` : `HTTP ${status}`
}
