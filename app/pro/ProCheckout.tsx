'use client'

import { useUser, useClerk } from '@clerk/nextjs'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useProStatus } from '@/lib/useIsPro'
import { usePaymentsAvailable } from '@/lib/usePaymentsAvailable'
import { trackProPurchase, trackViewItem, trackAddToCart, trackBeginCheckout } from '@/lib/analytics'
import { PLAN_PRICES } from '@/lib/proPlans'

declare global {
  interface Window {
    Cashfree?: (opts: { mode: 'sandbox' | 'production' }) => {
      subscriptionsCheckout: (opts: {
        subsSessionId: string
        redirectTarget?: string
      }) => Promise<{ error?: { message?: string } }>
    }
  }
}

interface Props {
  plan: 'daily' | 'monthly' | 'yearly'
  cta: string
}

export default function ProCheckout({ plan, cta }: Props) {
  const { isSignedIn } = useUser()
  const { openSignIn } = useClerk()
  const router = useRouter()
  // A user whose plan is cancelling still has Pro but is allowed to buy a new
  // plan (change-plan sends them here) — only a renewing plan blocks checkout.
  const { isPro: hasPro, cancelling } = useProStatus()
  const isPro = hasPro && !cancelling
  const planValue = PLAN_PRICES[plan]
  const available = usePaymentsAvailable()

  // view_item: fires once per plan card actually shown to someone who could
  // buy it. Guarded on isPro (not just mount) so a visitor who upgrades in
  // another tab doesn't retroactively get counted as having viewed a plan
  // they can no longer purchase.
  useEffect(() => {
    if (!isPro) trackViewItem(plan, planValue)
  }, [isPro, plan, planValue])

  const [loading, setLoading] = useState(false)
  const [phone, setPhone] = useState('')
  const [needPhone, setNeedPhone] = useState(false)
  const [status, setStatus] = useState<'idle' | 'paying' | 'activating' | 'done' | 'delayed' | 'error' | 'paused'>('idle')

  async function handleClick() {
    if (!isSignedIn) {
      openSignIn({ fallbackRedirectUrl: '/pro' })
      return
    }
    // Belt-and-suspenders: the button below already swaps to a "Manage
    // subscription" link when isPro, but guard the handler itself too so a
    // stale isPro read (e.g. hook hasn't resolved yet) can never start a
    // second, duplicate paid subscription for someone already on Pro.
    if (isPro) {
      router.push('/account')
      return
    }

    // add_to_cart: purchase intent, before the phone gate or the checkout
    // request — captures clicks that never make it to begin_checkout too.
    trackAddToCart(plan, planValue)

    const digits = phone.replace(/\D/g, '')
    if (digits.length < 10) {
      setNeedPhone(true)
      return
    }

    setLoading(true)
    setStatus('paying')
    try {
      trackBeginCheckout(plan, planValue)
      const res = await fetch('/api/cashfree/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan, phone }),
      })
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}))
        if ((errBody as { paused?: boolean }).paused) {
          setStatus('paused')
          return
        }
        throw new Error((errBody as { error?: string }).error ?? 'Checkout failed')
      }
      const { subscriptionSessionId, mode } = await res.json() as {
        subscriptionSessionId: string
        mode: 'sandbox' | 'production'
      }

      if (!window.Cashfree) {
        throw new Error('Cashfree SDK failed to load — refresh and try again')
      }

      const cashfree = window.Cashfree({ mode: mode ?? 'sandbox' })
      const result = await cashfree.subscriptionsCheckout({
        subsSessionId: subscriptionSessionId,
        redirectTarget: '_self',
      })
      if (result?.error) {
        throw new Error(result.error.message ?? 'Checkout failed')
      }
      // redirectTarget _self normally navigates away; if not, poll here
      setStatus('activating')
      const activation = await pollUntilPro()
      if (activation) {
        if (activation.merchantSubId) {
          trackProPurchase(activation.plan ?? plan, PLAN_PRICES[plan], activation.merchantSubId)
        }
        setStatus('done')
        router.push('/options')
      } else {
        setStatus('delayed')
      }
    } catch (err: unknown) {
      console.error('[ProCheckout]', err)
      setStatus('error')
    } finally {
      setLoading(false)
    }
  }

  async function pollUntilPro(maxAttempts = 15): Promise<{ plan: string | null; merchantSubId: string | null } | null> {
    for (let i = 0; i < maxAttempts; i++) {
      await new Promise(r => setTimeout(r, 2000))
      const res = await fetch('/api/cashfree/poll-status')
      if (res.ok) {
        const { isPro, cancelling: stillCancelling, plan: activatedPlan, merchantSubId } = await res.json()
        if (isPro && !stillCancelling) return { plan: activatedPlan ?? null, merchantSubId: merchantSubId ?? null }
      }
    }
    return null
  }

  const paused = !available || status === 'paused'

  const label =
    paused ? 'Payments paused' :
    status === 'paying' ? 'Processing...' :
    status === 'activating' ? 'Activating Pro...' :
    status === 'done' ? 'Redirecting...' :
    status === 'delayed' ? 'Payment received — activating (check My Account shortly)' :
    status === 'error' ? 'Something went wrong — try again' :
    cta

  const disabled = paused || loading || status === 'delayed' || status === 'done'

  if (isPro) {
    return (
      <Link
        href="/account"
        style={{
          display: 'block', width: '100%', marginTop: '0.6rem', padding: '0.55rem',
          background: 'var(--surface-3)', color: 'var(--ink-2)', border: '1px solid var(--border)',
          borderRadius: 6, fontSize: '0.8rem', fontWeight: 600, textAlign: 'center',
          textDecoration: 'none', boxSizing: 'border-box',
        }}
      >
        You&apos;re already subscribed — Manage →
      </Link>
    )
  }

  return (
    <div>
      {(needPhone || phone.length > 0) && status === 'idle' && !paused && (
        <input
          type="tel"
          inputMode="numeric"
          placeholder="10-digit mobile (required)"
          value={phone}
          onChange={e => setPhone(e.target.value)}
          aria-label="Mobile number for payment"
          style={{
            width: '100%',
            marginTop: '0.55rem',
            padding: '0.45rem 0.55rem',
            border: '1px solid var(--border)',
            borderRadius: 6,
            fontSize: '0.78rem',
            fontFamily: 'var(--font-sans)',
            color: 'var(--ink)',
            background: 'var(--surface)',
          }}
        />
      )}
      <button
        onClick={handleClick}
        disabled={disabled}
        style={{
          width: '100%',
          marginTop: '0.6rem',
          padding: '0.55rem',
          background: disabled ? '#6b7280' : '#1a1a1a',
          color: '#fff',
          border: 'none',
          borderRadius: 6,
          fontSize: '0.8rem',
          fontWeight: 600,
          cursor: disabled ? 'not-allowed' : 'pointer',
        }}
      >
        {label}
      </button>
      {status === 'paused' && (
        <p role="status" style={{ marginTop: '0.4rem', fontSize: '0.75rem', color: 'var(--ink-3)', lineHeight: 1.4 }}>
          New payments are paused for a few days. You have not been charged.
        </p>
      )}
      {needPhone && phone.replace(/\D/g, '').length < 10 && status === 'idle' && (
        <p style={{ marginTop: '0.4rem', fontSize: '0.68rem', color: 'var(--ink-3)', lineHeight: 1.35 }}>
          Enter your mobile number to continue — required for UPI / card mandate.
        </p>
      )}
    </div>
  )
}
