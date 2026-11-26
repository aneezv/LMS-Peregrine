import { NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { requireAdminApi } from '@/utils/supabase/admin'
import {
  BundleConfigError,
  hasValidRazorpaySignature,
  readBundleConfig,
} from '@/lib/bundles'
import {
  grantReaderForOrder,
  razorpayCredentials,
  verifyRazorpayBundlePayment,
  type BundleOrderRow,
} from '@/lib/bundles-server'

export const runtime = 'nodejs'

type Body = {
  bundle_order_id?: string
  razorpay_order_id?: string
  razorpay_payment_id?: string
  razorpay_signature?: string
}

export async function POST(req: Request) {
  let config
  try {
    config = readBundleConfig()
  } catch (error) {
    if (error instanceof BundleConfigError) {
      return NextResponse.json({ error: 'Bundle is not configured.', code: error.code }, { status: 503 })
    }
    return NextResponse.json({ error: 'Bundle verification unavailable.' }, { status: 500 })
  }

  const credentials = razorpayCredentials()
  if (!credentials) {
    return NextResponse.json({ error: 'Razorpay is not configured.' }, { status: 503 })
  }

  let body: Body
  try {
    body = (await req.json()) as Body
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
  }

  const bundleOrderId = body.bundle_order_id?.trim()
  const orderId = body.razorpay_order_id?.trim()
  const paymentId = body.razorpay_payment_id?.trim()
  const signature = body.razorpay_signature?.trim()
  if (!bundleOrderId || !orderId || !paymentId || !signature) {
    return NextResponse.json({ error: 'Missing payment fields.' }, { status: 400 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  const adminGate = requireAdminApi()
  if (!adminGate.ok) return adminGate.response
  const admin = adminGate.admin

  const { data: orderData, error: orderError } = await admin
    .from('bundle_orders')
    .select('*')
    .eq('id', bundleOrderId)
    .eq('user_id', user.id)
    .maybeSingle()
  if (orderError) {
    return NextResponse.json({ error: 'Could not read bundle order.' }, { status: 500 })
  }
  const order = orderData as BundleOrderRow | null
  if (!order) return NextResponse.json({ error: 'Bundle order not found.' }, { status: 404 })
  if (order.status === 'refunded' || order.status === 'chargeback') {
    return NextResponse.json({ error: 'This order has been refunded.' }, { status: 409 })
  }
  if (!order.razorpay_order_id || order.razorpay_order_id !== orderId) {
    return NextResponse.json({ error: 'Payment order does not match.' }, { status: 400 })
  }
  if (
    order.razorpay_payment_id &&
    order.razorpay_payment_id !== paymentId
  ) {
    return NextResponse.json({ error: 'Order already has a different payment.' }, { status: 409 })
  }

  if (!hasValidRazorpaySignature(orderId, paymentId, signature, credentials.keySecret)) {
    return NextResponse.json({ error: 'Invalid payment signature.' }, { status: 400 })
  }

  const verified = await verifyRazorpayBundlePayment({
    order,
    paymentId,
    credentials,
  })
  if (!verified.ok) {
    console.error('[bundle-verify] authoritative Razorpay check failed', {
      bundle_order_id: order.id,
      error: verified.error,
    })
    return NextResponse.json(
      {
        error: 'Payment is not confirmed yet. We will update this order automatically.',
        code: 'PAYMENT_PENDING_CONFIRMATION',
      },
      { status: 502 },
    )
  }

  const { data: paidData, error: paidError } = await admin.rpc('bundle_mark_paid', {
    p_order_id: order.id,
    p_payment_id: paymentId,
    p_signature: signature,
  })
  if (paidError) {
    console.error('[bundle-verify] bundle_mark_paid failed', paidError)
    return NextResponse.json(
      {
        error: 'Payment was received, but access could not be updated. Support will reconcile it.',
        code: 'FULFILMENT_FAILED',
      },
      { status: 500 },
    )
  }

  let paidOrder = paidData as BundleOrderRow
  try {
    paidOrder = await grantReaderForOrder({ admin, config, order: paidOrder })
  } catch (error) {
    console.error('[bundle-verify] reader grant failed', error)
  }

  return NextResponse.json({
    ok: true,
    bundle_order_id: paidOrder.id,
    status: paidOrder.status,
    reader_grant_status: paidOrder.reader_grant_status,
  })
}
