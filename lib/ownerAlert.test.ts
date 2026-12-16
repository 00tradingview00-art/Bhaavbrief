import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { sendOwnerAlert } from './ownerAlert'

const fetchMock = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  process.env.BREVO_API_KEY = 'key'
  process.env.OWNER_ALERT_EMAIL = 'owner@example.test'
  process.env.SENDER_EMAIL = 'sender@example.test'
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete process.env.BREVO_API_KEY
  delete process.env.OWNER_ALERT_EMAIL
  delete process.env.SENDER_EMAIL
})

describe('sendOwnerAlert', () => {
  it('posts the alert to Brevo and reports success', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 201 })
    expect(await sendOwnerAlert('Subject', '<p>x</p>')).toBe(true)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.brevo.com/v3/smtp/email')
    expect(init.headers['api-key']).toBe('key')
    const body = JSON.parse(init.body)
    expect(body.to).toEqual([{ email: 'owner@example.test' }])
    expect(body.sender.email).toBe('sender@example.test')
    expect(body.subject).toBe('Subject')
    expect(body.htmlContent).toBe('<p>x</p>')
  })

  it('sends nothing and says so when the recipient is not configured', async () => {
    delete process.env.OWNER_ALERT_EMAIL
    expect(await sendOwnerAlert('Subject', 'x')).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('OWNER_ALERT_EMAIL not set'))
  })

  it('sends nothing when the Brevo key is missing', async () => {
    delete process.env.BREVO_API_KEY
    expect(await sendOwnerAlert('Subject', 'x')).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns false, not an exception, when Brevo rejects the key', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 401 })
    expect(await sendOwnerAlert('Subject', 'x')).toBe(false)
  })

  it('returns false, not an exception, when the network fails', async () => {
    fetchMock.mockRejectedValue(new Error('network down'))
    await expect(sendOwnerAlert('Subject', 'x')).resolves.toBe(false)
  })
})
