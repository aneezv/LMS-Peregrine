import { NextResponse } from 'next/server'
import crypto from 'node:crypto'
import { createAdminClient } from '@/utils/supabase/admin'

export const runtime = 'nodejs'

type RazorpayWebhookEvent = {
  event?: string
  payload?: {
    payment?: {
      entity?: {
        id?: string
        order_id?: string
        amount?: number
        currency?: string
        status?: string
      }
    }
  }
}

type PaymentRow = {
  id: string
  user_id: string
  course_id: string
  status: string
  razorpay_payment_id: string | null
  amount_paise: number
  currency: string
  coupon_id: string | null
  discount_paise: number | null
}

export async function POST(req: Request) {
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET
  if (!webhookSecret) {
    return NextResponse.json({ error: 'Webhook not configured.' }, { status: 503 })
  }

  const rawBody = await req.text()
  const signature = req.headers.get('x-razorpay-signature') ?? ''
  const expected = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex')

  let signatureValid = false
  try {
    signatureValid = crypto.timingSafeEqual(
      Buffer.from(expected, 'hex'),
      Buffer.from(signature, 'hex'),
    )
  } catch {
    signatureValid = false
  }
  if (!signatureValid) {
    return NextResponse.json({ error: 'Invalid signature.' }, { status: 400 })
  }

  let event: RazorpayWebhookEvent
  try {
    event = JSON.parse(rawBody) as RazorpayWebhookEvent
  } catch {
    return NextResponse.json({ error: 'Invalid JSON.' }, { status: 400 })
  }
  if (event.event !== 'payment.captured') {
    return NextResponse.json({ ok: true, skipped: true })
  }

  const payment = event.payload?.payment?.entity
  const paymentId = payment?.id
  const orderId = payment?.order_id
  if (!paymentId || !orderId || !Number.isSafeInteger(payment?.amount)) {
    return NextResponse.json({ error: 'Missing payment data.' }, { status: 400 })
  }

  const admin = createAdminClient()
  if (!admin) {
    return NextResponse.json({ error: 'Admin client unavailable.' }, { status: 503 })
  }

  const { data: rowData, error: rowError } = await admin
    .from('course_payments')
    .select('id, user_id, course_id, status, razorpay_payment_id, amount_paise, currency, coupon_id, discount_paise')
    .eq('razorpay_order_id', orderId)
    .maybeSingle()
  if (rowError) {
    console.error('[razorpay-webhook] payment ledger lookup failed', rowError.message)
    return NextResponse.json({ error: 'Payment ledger unavailable.' }, { status: 500 })
  }
  const paymentRow = rowData as PaymentRow | null
  if (!paymentRow) return NextResponse.json({ ok: true, skipped: true })

  if (
    payment.status !== 'captured' ||
    payment.currency !== paymentRow.currency ||
    payment.currency !== 'INR' ||
    Number(payment.amount) !== Number(paymentRow.amount_paise)
  ) {
    console.error('[razorpay-webhook] captured payment does not match local order', {
      order_id: orderId,
      payment_id: paymentId,
      local_amount: paymentRow.amount_paise,
      event_amount: payment.amount,
      local_currency: paymentRow.currency,
      event_currency: payment.currency,
    })
    return NextResponse.json({ error: 'Payment does not match the local order.' }, { status: 400 })
  }

  if (paymentRow.status === 'paid') {
    if (paymentRow.razorpay_payment_id !== paymentId) {
      return NextResponse.json({ error: 'Order already has a different payment.' }, { status: 409 })
    }
    return NextResponse.json({ ok: true, already: true })
  }
  if (paymentRow.status !== 'created') {
    return NextResponse.json({ error: 'Payment order is not eligible for fulfillment.' }, { status: 409 })
  }

  const { error: completionError } = await admin.rpc('complete_course_payment', {
    p_order_id: orderId,
    p_user_id: paymentRow.user_id,
    p_course_id: paymentRow.course_id,
    p_payment_id: paymentId,
    p_signature: null,
  })
  if (completionError) {
    console.error('[razorpay-webhook] atomic payment fulfillment failed', {
      order_id: orderId,
      error: completionError.message,
    })
    return NextResponse.json({ error: 'Enrollment fulfillment failed.' }, { status: 500 })
  }

  if (paymentRow.coupon_id) {
    const { error: redemptionError } = await admin.from('coupon_redemptions').insert({
      coupon_id: paymentRow.coupon_id,
      user_id: paymentRow.user_id,
      course_id: paymentRow.course_id,
      course_payment_id: paymentRow.id,
      discount_paise: paymentRow.discount_paise ?? 0,
    })
    if (!redemptionError) {
      const { data: rpc, error: rpcError } = await admin.rpc('increment_coupon_usage', {
        p_coupon_id: paymentRow.coupon_id,
      })
      if (rpcError) {
        console.error('[razorpay-webhook] coupon increment failed', {
          coupon_id: paymentRow.coupon_id,
          payment_id: paymentRow.id,
          error: rpcError.message,
        })
      } else if ((rpc as Array<{ capped?: boolean }> | null)?.[0]?.capped) {
        console.warn('[razorpay-webhook] coupon cap exceeded post-payment', {
          coupon_id: paymentRow.coupon_id,
          payment_id: paymentRow.id,
        })
      }
    }
  }

  return NextResponse.json({ ok: true })
}
