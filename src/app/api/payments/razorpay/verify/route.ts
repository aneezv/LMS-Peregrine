import { NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { createAdminClient } from '@/utils/supabase/admin'
import { hasValidRazorpaySignature, matchesCoursePayment } from '@/lib/bundles'
import {
  fetchRazorpayOrder,
  fetchRazorpayPayment,
  razorpayCredentials,
} from '@/lib/bundles-server'

export const runtime = 'nodejs'

type Body = {
  razorpay_order_id?: string
  razorpay_payment_id?: string
  razorpay_signature?: string
  course_id?: string
}

type PaymentRow = {
  id: string
  user_id: string
  course_id: string
  razorpay_payment_id: string | null
  amount_paise: number
  currency: string
  status: string
  coupon_id: string | null
  discount_paise: number | null
}

async function ensureProfile(
  user: { id: string; email?: string | null; user_metadata?: Record<string, unknown> | null },
): Promise<void> {
  const admin = createAdminClient()
  if (!admin) return
  const fullName =
    (user.user_metadata?.full_name as string | undefined) ??
    (user.user_metadata?.name as string | undefined) ??
    null
  await admin
    .from('profiles')
    .upsert(
      { id: user.id, email: user.email ?? null, full_name: fullName },
      { onConflict: 'id', ignoreDuplicates: true },
    )
}

export async function POST(req: Request) {
  const credentials = razorpayCredentials()
  if (!credentials) {
    return NextResponse.json({ error: 'Razorpay is not configured for this environment.' }, { status: 503 })
  }

  let body: Body
  try {
    body = (await req.json()) as Body
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
  }
  const orderId = body.razorpay_order_id?.trim()
  const paymentId = body.razorpay_payment_id?.trim()
  const signature = body.razorpay_signature?.trim()
  const requestedCourseId = body.course_id?.trim()
  if (!orderId || !paymentId || !signature || !requestedCourseId) {
    return NextResponse.json({ error: 'Missing fields.' }, { status: 400 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  }

  if (!hasValidRazorpaySignature(orderId, paymentId, signature, credentials.keySecret)) {
    return NextResponse.json({ error: 'Invalid payment signature.' }, { status: 400 })
  }

  const admin = createAdminClient()
  if (!admin) {
    return NextResponse.json({ error: 'Payment fulfillment is not configured.' }, { status: 503 })
  }

  const { data: rowData, error: rowError } = await admin
    .from('course_payments')
    .select('id, user_id, course_id, razorpay_payment_id, amount_paise, currency, status, coupon_id, discount_paise')
    .eq('razorpay_order_id', orderId)
    .eq('user_id', user.id)
    .maybeSingle()
  if (rowError) {
    console.error('[razorpay-verify] payment ledger lookup failed', rowError.message)
    return NextResponse.json({ error: 'Could not verify payment order.' }, { status: 500 })
  }
  const paymentRow = rowData as PaymentRow | null
  if (!paymentRow) {
    return NextResponse.json({ error: 'Payment order not found for this account.' }, { status: 404 })
  }
  if (paymentRow.course_id !== requestedCourseId || paymentRow.currency !== 'INR') {
    return NextResponse.json({ error: 'Payment order does not match the selected course.' }, { status: 400 })
  }
  if (paymentRow.status === 'failed') {
    return NextResponse.json({ error: 'This payment order is not eligible for fulfillment.' }, { status: 409 })
  }
  if (paymentRow.status === 'paid') {
    if (paymentRow.razorpay_payment_id !== paymentId) {
      return NextResponse.json({ error: 'Order already has a different payment.' }, { status: 409 })
    }
    return NextResponse.json({ ok: true, already: true, course_id: paymentRow.course_id })
  }

  let remoteOrder
  let remotePayment
  try {
    ;[remoteOrder, remotePayment] = await Promise.all([
      fetchRazorpayOrder(orderId, credentials),
      fetchRazorpayPayment(paymentId, credentials),
    ])
  } catch (error) {
    console.error('[razorpay-verify] Razorpay API verification failed', {
      order_id: orderId,
      error: error instanceof Error ? error.message : 'unknown error',
    })
    return NextResponse.json({ error: 'Payment confirmation is temporarily unavailable.' }, { status: 502 })
  }

  const amountPaise = Number(paymentRow.amount_paise)
  if (!matchesCoursePayment({
    order: remoteOrder,
    payment: remotePayment,
    expectedOrderId: orderId,
    expectedPaymentId: paymentId,
    expectedAmountPaise: amountPaise,
    expectedCurrency: paymentRow.currency,
    expectedUserId: paymentRow.user_id,
    expectedCourseId: paymentRow.course_id,
  })) {
    console.warn('[razorpay-verify] Razorpay payment did not match the payment ledger', {
      order_id: orderId,
      payment_id: paymentId,
      course_id: paymentRow.course_id,
    })
    return NextResponse.json({ error: 'Payment details do not match this order.' }, { status: 400 })
  }
  await ensureProfile(user)
  const { error: completionError } = await admin.rpc('complete_course_payment', {
    p_order_id: orderId,
    p_user_id: user.id,
    p_course_id: paymentRow.course_id,
    p_payment_id: paymentId,
    p_signature: signature,
  })
  if (completionError) {
    console.error('[razorpay-verify] atomic payment fulfillment failed', {
      order_id: orderId,
      error: completionError.message,
    })
    return NextResponse.json(
      { error: 'Payment was confirmed, but access could not be updated yet. Please contact support.' },
      { status: 500 },
    )
  }

  if (paymentRow.coupon_id) {
    const { error: redemptionError } = await admin.from('coupon_redemptions').insert({
      coupon_id: paymentRow.coupon_id,
      user_id: user.id,
      course_id: paymentRow.course_id,
      course_payment_id: paymentRow.id,
      discount_paise: paymentRow.discount_paise ?? 0,
    })
    if (!redemptionError) {
      const { data: rpc, error: rpcError } = await admin.rpc('increment_coupon_usage', {
        p_coupon_id: paymentRow.coupon_id,
      })
      if (rpcError) {
        console.error('[razorpay-verify] coupon increment failed', {
          coupon_id: paymentRow.coupon_id,
          payment_id: paymentRow.id,
          error: rpcError.message,
        })
      } else if ((rpc as Array<{ capped?: boolean }> | null)?.[0]?.capped) {
        console.warn('[razorpay-verify] coupon cap exceeded post-payment', {
          coupon_id: paymentRow.coupon_id,
          payment_id: paymentRow.id,
        })
      }
    }
  }

  return NextResponse.json({ ok: true, course_id: paymentRow.course_id })
}
