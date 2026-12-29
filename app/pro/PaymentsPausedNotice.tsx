'use client'

import { usePaymentsAvailable } from '@/lib/usePaymentsAvailable'

export default function PaymentsPausedNotice() {
  if (usePaymentsAvailable()) return null
  return (
    <div
      role="status"
      style={{
        marginBottom: '1.5rem', padding: '0.85rem 1rem', borderRadius: 8,
        background: '#FFF6E0', border: '1px solid #F0D585',
        fontSize: '0.9rem', color: '#8A5A00', lineHeight: 1.6,
      }}
    >
      <strong>New Pro payments are paused.</strong> We are fixing a technical problem and expect it to take a few
      days. If you have already paid and don&apos;t see Pro, or want to cancel a plan, write to{' '}
      <a href="mailto:support@bhaavbrief.in" style={{ color: 'inherit', textDecoration: 'underline' }}>support@bhaavbrief.in</a>.
    </div>
  )
}
