import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { describeEiaError } from './eiaError.mjs'

const SCRIPTS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const FAKE = 'FAKEKEY123'

describe('describeEiaError', () => {
  it('names the EIA error code and message', () => {
    const body = JSON.stringify({ error: { code: 'API_KEY_INVALID', message: 'An invalid api_key was supplied.' } })
    expect(describeEiaError(403, body, FAKE)).toBe('HTTP 403 (API_KEY_INVALID: An invalid api_key was supplied.)')
  })

  it('accepts a string error', () => {
    expect(describeEiaError(400, '{"error":"bad facet"}', FAKE)).toBe('HTTP 400 (bad facet)')
  })

  it('says so when the body is not JSON, without printing it', () => {
    const line = describeEiaError(403, '<html>Access Denied for runner</html>', FAKE)
    expect(line).toBe('HTTP 403 (non-JSON response body)')
  })

  it('returns just the status when there is no error field', () => {
    expect(describeEiaError(500, '{}', FAKE)).toBe('HTTP 500')
  })

  it('never lets the key or an api_key parameter through', () => {
    const body = JSON.stringify({ error: { message: `key ${FAKE} rejected at ?api_key=OTHERKEY&x=1` } })
    const line = describeEiaError(403, body, FAKE)
    expect(line).not.toContain(FAKE)
    expect(line).not.toContain('OTHERKEY')
  })

  it('does not leave part of the key when the message is cut off', () => {
    const body = JSON.stringify({ error: { message: 'x'.repeat(195) + FAKE } })
    expect(describeEiaError(403, body, FAKE)).not.toContain('FAKE')
  })
})

describe('callers', () => {
  it('both EIA readers report failures through the shared helper', () => {
    // The engine reads EIA through lib/eiaWeekly.mjs.
    for (const file of ['fetch-eia-data.mjs', 'lib/eiaWeekly.mjs']) {
      const src = fs.readFileSync(path.join(SCRIPTS, file), 'utf8')
      expect(src, file).toContain('describeEiaError(')
    }
  })
})
