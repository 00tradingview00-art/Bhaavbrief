import { NextResponse } from 'next/server'
import { canRecordPaymentsCached } from '@/lib/paymentsAvailable'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// Lets the Pro page say that payments are paused before anyone tries to pay.
// The checkout route makes its own check, so this answer may be a few minutes old.
export async function GET(): Promise<NextResponse> {
  return NextResponse.json({ available: await canRecordPaymentsCached() })
}
