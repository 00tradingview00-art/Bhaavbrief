import { NextRequest, NextResponse } from 'next/server'
import { checkoutSite } from '@/lib/cashfree'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/** Cashfree POSTs auth result here — redirect to /pro to poll webhook activation. */
export async function POST(req: NextRequest): Promise<NextResponse> {
  return NextResponse.redirect(`${checkoutSite(req.url)}/pro?paid=1`, 303)
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  return NextResponse.redirect(`${checkoutSite(req.url)}/pro?paid=1`, 303)
}
