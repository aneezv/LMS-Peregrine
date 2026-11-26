import crypto from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { requireAdminApi } from '@/utils/supabase/admin'
import { hasValidRazorpayWebhookSignature, readBundleConfig } from '@/lib/bundles'
import {
  grantReaderForOrder,
  razorpayCredentials,
  recordBundleEvent,
  revokeReaderForOrder,
  verifyRazorpayBundlePayment,
  type BundleOrderRow,
} from '@/lib/bundles-server'

export const runtime = 'nodejs'

type RazorpayWebhook = {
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
    refund?: {
      entity?: {
        id?: string
        payment_id?: string
        amount?: number
        status?: string
      }
    }
    dispute?: {
      entity?: {
        id?: string
        payment_id?: string
        amount?: number
        status?: string
      }
    }
  }
}

async function findOrderByRazorpayOrder(admin: SupabaseClient, razorpayOrderId: string) {
  const { data, error } = await admin
    .from('bundle_orders')
    .select('*')
    .eq('razorpay_order_id', razorpayOrderId)
    .maybeSingle()
  if (error) throw new Error(`Could not find bundle order: ${error.message}`)
  return (data as BundleOrderRow | null) ?? null
}

async function findOrderByPayment(admin: SupabaseClient, paymentId: string) {
  const { data, error } = await admin
    .from('bundle_orders')
    .select('*')
    .eq('razorpay_payment_id', paymentId)
    .maybeSingle()
  if (error) throw new Error(`Could not find bundle order: ${error.message}`)
  return (data as BundleOrderRow | null) ?? null
}

async function clearReaderRevokeError(admin: SupabaseClient, order: BundleOrderRow) {
  if (!order.last_error) return
  const { error } = await admin
    .from('bundle_orders')
    .update({ last_error: null, updated_at: new Date().toISOString() })
    .eq('id', order.id)
  if (error) {
    console.error('[bundle-webhook] could not clear prior revoke error', {
      orderId: order.id,
      message: error.message,
    })
  }
}

function eventIdFor(req: Request, rawBody: string): string {
  const header = req.headers.get('x-razorpay-event-id')?.trim()
  if (header) return header
  return `sha256_${crypto.createHash('sha256').update(rawBody).digest('hex')}`
}

export async function POST(req: Request) {
  const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET ?? '').trim()
  if (!webhookSecret) {
    return NextResponse.json({ error: 'Webhook not configured.' }, { status: 500 })
  }

  const rawBody = await req.text()
  const signature = req.headers.get('x-razorpay-signature') ?? ''
  if (!hasValidRazorpayWebhookSignature(rawBody, signature, webhookSecret)) {
    return NextResponse.json({ error: 'Invalid signature.' }, { status: 400 })
  }

  let event: RazorpayWebhook
  try {
    event = JSON.parse(rawBody) as RazorpayWebhook
  } catch {
    return NextResponse.json({ error: 'Invalid JSON.' }, { status: 400 })
  }

  const eventType = event.event?.trim()
  if (!eventType) return NextResponse.json({ error: 'Missing event type.' }, { status: 400 })

  const adminGate = requireAdminApi()
  if (!adminGate.ok) return adminGate.response
  const admin = adminGate.admin

  const eventId = eventIdFor(req, rawBody)
  const { data: existing } = await admin
    .from('bundle_payment_events')
    .select('id, error')
    .eq('razorpay_event_id', eventId)
    .maybeSingle()
  if (existing && !existing.error) {
    return NextResponse.json({ ok: true, already_processed: true })
  }

  const payload = event as unknown as Record<string, unknown>
  let order: BundleOrderRow | null = null

  try {
    if (eventType === 'payment.captured') {
      const paymentId = event.payload?.payment?.entity?.id
      const razorpayOrderId = event.payload?.payment?.entity?.order_id
      if (!paymentId || !razorpayOrderId) {
        return NextResponse.json({ error: 'Missing payment data.' }, { status: 400 })
      }
      order = await findOrderByRazorpayOrder(admin, razorpayOrderId)
      if (!order) {
        await recordBundleEvent(admin, {
          eventId,
          eventType,
          orderId: null,
          payload,
        })
        return NextResponse.json({ ok: true, skipped: true })
      }
      if (order.status === 'refunded' || order.status === 'chargeback') {
        await recordBundleEvent(admin, { eventId, eventType, orderId: order.id, payload })
        return NextResponse.json({ ok: true, skipped: true })
      }

      if (!(order.status === 'paid' && order.razorpay_payment_id === paymentId)) {
        const credentials = razorpayCredentials()
        if (!credentials) {
          throw new Error('Razorpay credentials missing while handling payment.captured.')
        }
        const verified = await verifyRazorpayBundlePayment({
          order,
          paymentId,
          credentials,
        })
        if (!verified.ok) {
          await recordBundleEvent(admin, {
            eventId,
            eventType,
            orderId: order.id,
            payload,
            error: verified.error,
          })
          return NextResponse.json({ error: 'Payment verification failed.' }, { status: 400 })
        }

        const { data, error } = await admin.rpc('bundle_mark_paid', {
          p_order_id: order.id,
          p_payment_id: paymentId,
          p_signature: null,
        })
        if (error) throw new Error(error.message)
        order = data as BundleOrderRow
      }

      const config = readBundleConfig()
      order = await grantReaderForOrder({ admin, config, order })
      if (order.reader_grant_status !== 'granted') {
        throw new Error(order.last_error ?? 'Reader grant failed.')
      }

      await recordBundleEvent(admin, { eventId, eventType, orderId: order.id, payload })
      return NextResponse.json({
        ok: true,
        status: order.status,
        reader_grant_status: order.reader_grant_status,
      })
    }

    if (eventType === 'payment.failed') {
      const razorpayOrderId = event.payload?.payment?.entity?.order_id
      if (!razorpayOrderId) {
        await recordBundleEvent(admin, { eventId, eventType, orderId: null, payload })
        return NextResponse.json({ ok: true, skipped: true })
      }
      order = await findOrderByRazorpayOrder(admin, razorpayOrderId)
      if (!order) {
        await recordBundleEvent(admin, { eventId, eventType, orderId: null, payload })
        return NextResponse.json({ ok: true, skipped: true })
      }
      const { data, error } = await admin.rpc('bundle_mark_failed', {
        p_order_id: order.id,
        p_error: 'Razorpay reported payment.failed',
      })
      if (error) throw new Error(error.message)
      order = data as BundleOrderRow
      await recordBundleEvent(admin, { eventId, eventType, orderId: order.id, payload })
      return NextResponse.json({ ok: true, status: order.status })
    }

    if (eventType === 'refund.processed' || eventType === 'refund.created') {
      if (eventType === 'refund.created') {
        await recordBundleEvent(admin, { eventId, eventType, orderId: null, payload })
        return NextResponse.json({ ok: true, skipped: true })
      }

      const refund = event.payload?.refund?.entity
      const paymentId = refund?.payment_id
      const refundAmount = Number(refund?.amount)
      if (!paymentId || !Number.isSafeInteger(refundAmount) || refundAmount <= 0) {
        await recordBundleEvent(admin, { eventId, eventType, orderId: null, payload })
        return NextResponse.json({ ok: true, skipped: true })
      }
      order = await findOrderByPayment(admin, paymentId)
      if (!order) {
        await recordBundleEvent(admin, { eventId, eventType, orderId: null, payload })
        return NextResponse.json({ ok: true, skipped: true })
      }

      const { error: refundError } = await admin.from('bundle_refunds').insert({
        order_id: order.id,
        razorpay_event_id: eventId,
        razorpay_refund_id: refund?.id ?? null,
        amount_paise: refundAmount,
        status: refund?.status ?? 'processed',
      })
      if (refundError && refundError.code !== '23505') throw new Error(refundError.message)

      const { data: refunds, error: sumError } = await admin
        .from('bundle_refunds')
        .select('amount_paise')
        .eq('order_id', order.id)
      if (sumError) throw new Error(sumError.message)
      const totalRefunded = ((refunds as Array<{ amount_paise: number }> | null) ?? []).reduce(
        (sum, row) => sum + Math.max(0, Number(row.amount_paise) || 0),
        0,
      )

      const { error: totalError } = await admin
        .from('bundle_orders')
        .update({ refunded_amount_paise: totalRefunded, updated_at: new Date().toISOString() })
        .eq('id', order.id)
      if (totalError) throw new Error(`Could not record refund total: ${totalError.message}`)

      const fullRefund =
        totalRefunded >= order.amount_paise ||
        order.status === 'refunded' ||
        order.status === 'chargeback'

      if (fullRefund && order.status !== 'refunded' && order.status !== 'chargeback') {
        const { data, error } = await admin.rpc('bundle_revoke', {
          p_order_id: order.id,
          p_new_status: 'refunded',
          p_reason: `Full refund (${totalRefunded} paise)`,
        })
        if (error) throw new Error(error.message)
        order = data as BundleOrderRow
      }

      if (fullRefund) {
        const config = readBundleConfig()
        const revoked = await revokeReaderForOrder({
          config,
          order,
          reason: 'Bundle refunded',
        })
        if (!revoked.ok) {
          await admin
            .from('bundle_orders')
            .update({
              last_error: `Refunded locally; reader revoke failed: ${revoked.error ?? 'unknown'}`,
              updated_at: new Date().toISOString(),
            })
            .eq('id', order.id)
          await recordBundleEvent(admin, {
            eventId,
            eventType,
            orderId: order.id,
            payload,
            error: revoked.error ?? 'Reader revoke failed',
          })
          return NextResponse.json({ error: 'Reader revocation pending.' }, { status: 500 })
        }
        await clearReaderRevokeError(admin, order)
      }

      await recordBundleEvent(admin, { eventId, eventType, orderId: order.id, payload })
      return NextResponse.json({ ok: true, status: order.status, refunded_paise: totalRefunded })
    }

    if (eventType.startsWith('payment.dispute.')) {
      const dispute = event.payload?.dispute?.entity
      const paymentId = dispute?.payment_id
      if (!paymentId) {
        await recordBundleEvent(admin, { eventId, eventType, orderId: null, payload })
        return NextResponse.json({ ok: true, skipped: true })
      }
      order = await findOrderByPayment(admin, paymentId)
      if (!order) {
        await recordBundleEvent(admin, { eventId, eventType, orderId: null, payload })
        return NextResponse.json({ ok: true, skipped: true })
      }

      const isLost =
        eventType === 'payment.dispute.lost' ||
        (eventType === 'payment.dispute.closed' && dispute?.status === 'lost')
      const isChargeback = eventType === 'payment.dispute.created'
      const revokeAccess = isLost || isChargeback || order.status === 'chargeback'

      if ((isLost || isChargeback) && order.status !== 'refunded' && order.status !== 'chargeback') {
        const { data, error } = await admin.rpc('bundle_revoke', {
          p_order_id: order.id,
          p_new_status: 'chargeback',
          p_reason: `Razorpay dispute ${eventType}`,
        })
        if (error) throw new Error(error.message)
        order = data as BundleOrderRow
      }

      if (revokeAccess) {
        const config = readBundleConfig()
        const revoked = await revokeReaderForOrder({
          config,
          order,
          reason: 'Bundle chargeback',
        })
        if (!revoked.ok) {
          await admin
            .from('bundle_orders')
            .update({
              last_error: `Chargeback recorded locally; reader revoke failed: ${revoked.error ?? 'unknown'}`,
              updated_at: new Date().toISOString(),
            })
            .eq('id', order.id)
          await recordBundleEvent(admin, {
            eventId,
            eventType,
            orderId: order.id,
            payload,
            error: revoked.error ?? 'Reader revoke failed',
          })
          return NextResponse.json({ error: 'Reader revocation pending.' }, { status: 500 })
        }
        await clearReaderRevokeError(admin, order)
      }

      await recordBundleEvent(admin, { eventId, eventType, orderId: order.id, payload })
      return NextResponse.json({ ok: true, status: order.status })
    }

    await recordBundleEvent(admin, { eventId, eventType, orderId: null, payload })
    return NextResponse.json({ ok: true, skipped: true })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Webhook processing failed.'
    console.error('[bundle-webhook] processing failed', { eventType, eventId, message })
    await recordBundleEvent(admin, {
      eventId,
      eventType,
      orderId: order?.id ?? null,
      payload,
      error: message.slice(0, 1000),
    }).catch(() => undefined)
    return NextResponse.json({ error: 'Webhook processing failed.' }, { status: 500 })
  }
}
