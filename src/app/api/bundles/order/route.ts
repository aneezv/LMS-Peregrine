import crypto from 'node:crypto'
import { NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { requireAdminApi } from '@/utils/supabase/admin'
import { BundleConfigError, isValidEmail, normalizeEmail, readBundleConfig } from '@/lib/bundles'
import {
  getPaidBundleOrder,
  quoteBundleForUser,
  razorpayCredentials,
  type BundleOrderRow,
} from '@/lib/bundles-server'

export const runtime = 'nodejs'

function configErrorResponse(error: unknown) {
  if (error instanceof BundleConfigError) {
    return NextResponse.json(
      { error: 'Bundle checkout is not configured.', code: error.code },
      { status: 503 },
    )
  }
  return NextResponse.json({ error: 'Bundle checkout is unavailable.' }, { status: 500 })
}

export async function POST() {
  let config
  try {
    config = readBundleConfig()
  } catch (error) {
    return configErrorResponse(error)
  }

  if (!config.salesEnabled || !config.readerEnabled) {
    return NextResponse.json({ error: 'Bundle sales are not enabled.' }, { status: 503 })
  }

  const credentials = razorpayCredentials()
  if (!credentials) {
    return NextResponse.json({ error: 'Razorpay is not configured.' }, { status: 503 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  }
  if (!user.email_confirmed_at || !user.email || !isValidEmail(user.email)) {
    return NextResponse.json(
      { error: 'Verify your email before buying the bundle.', code: 'EMAIL_NOT_VERIFIED' },
      { status: 403 },
    )
  }

  const adminGate = requireAdminApi()
  if (!adminGate.ok) return adminGate.response
  const admin = adminGate.admin

  try {
    const existing = await getPaidBundleOrder(admin, user.id, config.slug)
    if (existing) {
      return NextResponse.json(
        {
          error: 'You already own this bundle.',
          bundle_order_id: existing.id,
          status: existing.status,
        },
        { status: 409 },
      )
    }

    const { data: course, error: courseError } = await admin
      .from('courses')
      .select('id, title, status')
      .eq('id', config.courseId)
      .maybeSingle()
    if (courseError || !course) {
      return NextResponse.json({ error: 'Bundle course is not available.' }, { status: 503 })
    }

    const quoted = await quoteBundleForUser({ admin, config, user })
    const quote = quoted.quote
    if (quoted.bookCreditUnavailable) {
      return NextResponse.json(
        {
          error: 'Your existing book purchase could not be verified. Please retry shortly.',
          code: 'BOOK_ELIGIBILITY_UNAVAILABLE',
        },
        { status: 503 },
      )
    }
    if (quote.amountPaise <= 0) {
      return NextResponse.json({ error: 'Bundle quote is invalid.' }, { status: 500 })
    }

    const cutoff = new Date(Date.now() - 15 * 60 * 1000).toISOString()
    const { data: pending } = await admin
      .from('bundle_orders')
      .select('*')
      .eq('user_id', user.id)
      .eq('bundle_slug', config.slug)
      .eq('status', 'created')
      .not('razorpay_order_id', 'is', null)
      .gte('created_at', cutoff)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    const pendingOrder = pending as BundleOrderRow | null
    if (
      pendingOrder?.razorpay_order_id &&
      pendingOrder.amount_paise === quote.amountPaise &&
      pendingOrder.list_paise === quote.listPaise &&
      pendingOrder.course_credit_paise === quote.courseCreditPaise &&
      pendingOrder.book_credit_paise === quote.bookCreditPaise
    ) {
      return NextResponse.json({
        ok: true,
        bundle_order_id: pendingOrder.id,
        order_id: pendingOrder.razorpay_order_id,
        amount: pendingOrder.amount_paise,
        currency: pendingOrder.currency,
        key_id: credentials.keyId,
        reused: true,
      })
    }

    const bundleOrderId = crypto.randomUUID()
    const { error: insertError } = await admin.from('bundle_orders').insert({
      id: bundleOrderId,
      user_id: user.id,
      bundle_slug: config.slug,
      course_id: config.courseId,
      contact_email: normalizeEmail(user.email),
      currency: config.currency,
      list_paise: quote.listPaise,
      amount_paise: quote.amountPaise,
      course_value_paise: config.courseValuePaise,
      book_value_paise: config.bookValuePaise,
      course_credit_paise: quote.courseCreditPaise,
      book_credit_paise: quote.bookCreditPaise,
      course_credit_source: quote.usesCourseCredit ? 'course_payments' : null,
      book_credit_source: quote.usesBookCredit ? 'reader_eligibility' : null,
      status: 'created',
      reader_email: normalizeEmail(user.email),
      reader_grant_status: 'pending',
    })
    if (insertError) {
      return NextResponse.json({ error: 'Could not create bundle order.' }, { status: 500 })
    }

    const auth = Buffer.from(`${credentials.keyId}:${credentials.keySecret}`).toString('base64')
    let razorpayOrder: { id?: string; amount?: number; currency?: string } = {}
    try {
      const response = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: quote.amountPaise,
          currency: config.currency,
          receipt: `bnd_${bundleOrderId.replace(/-/g, '').slice(0, 32)}`,
          notes: {
            product_type: 'bundle',
            bundle_slug: config.slug,
            bundle_order_id: bundleOrderId,
            user_id: user.id,
            email: normalizeEmail(user.email),
          },
        }),
        signal: AbortSignal.timeout(15000),
      })
      razorpayOrder = (await response.json().catch(() => ({}))) as {
        id?: string
        amount?: number
        currency?: string
      }
      if (!response.ok || !razorpayOrder.id) {
        throw new Error('Razorpay order create failed.')
      }
      if (
        Number(razorpayOrder.amount) !== quote.amountPaise ||
        razorpayOrder.currency !== config.currency
      ) {
        throw new Error('Razorpay order amount or currency mismatch.')
      }
    } catch (error) {
      await admin
        .from('bundle_orders')
        .update({
          status: 'failed',
          last_error: error instanceof Error ? error.message : 'Razorpay order create failed.',
          updated_at: new Date().toISOString(),
        })
        .eq('id', bundleOrderId)
      return NextResponse.json({ error: 'Could not start payment. Please retry.' }, { status: 502 })
    }

    const { error: updateError } = await admin
      .from('bundle_orders')
      .update({
        razorpay_order_id: razorpayOrder.id,
        updated_at: new Date().toISOString(),
      })
      .eq('id', bundleOrderId)
    if (updateError) {
      return NextResponse.json({ error: 'Could not attach payment order.' }, { status: 500 })
    }

    return NextResponse.json({
      ok: true,
      bundle_order_id: bundleOrderId,
      order_id: razorpayOrder.id,
      amount: razorpayOrder.amount ?? quote.amountPaise,
      currency: razorpayOrder.currency ?? config.currency,
      key_id: credentials.keyId,
      book_credit_unavailable: quoted.bookCreditUnavailable,
    })
  } catch (error) {
    if (error instanceof BundleConfigError) return configErrorResponse(error)
    console.error('[bundle-order] unexpected failure', error)
    return NextResponse.json({ error: 'Could not start bundle checkout.' }, { status: 500 })
  }
}
