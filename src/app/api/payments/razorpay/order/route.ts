import { NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { requireAdminApi } from '@/utils/supabase/admin'
import { amountInPaise, finalPrice } from '@/lib/course-price'
import { validateCouponForCourse, type CourseRow } from '@/lib/coupons'
import { razorpayCredentials } from '@/lib/bundles-server'
import { checkLmsIsolation, requestHost, resolveStorefrontCheckoutUrl } from '@/lib/deployment-environment'

export const runtime = 'nodejs'

type Body = { course_id?: string; coupon_code?: string }

// The central storefront is the only approved seller of these courses (₹1,499, one year).
// Direct LMS checkout for them is disabled unless LMS_DIRECT_CHECKOUT_ENABLED=true; buyers are
// sent to the storefront. Other LMS courses are unaffected. Existing enrollments are untouched.
const STOREFRONT_COURSE_IDS = (process.env.STOREFRONT_COURSE_IDS || '23c9297a-a4c2-4237-baa7-244646de1662')
  .split(',').map((v) => v.trim()).filter(Boolean)

function storefrontRedirect(req: Request, courseId?: string | null) {
  if (!courseId || process.env.LMS_DIRECT_CHECKOUT_ENABLED === 'true') return null
  if (!STOREFRONT_COURSE_IDS.includes(courseId)) return null
  // Environment-driven and fail-closed: production -> production storefront only; staging ->
  // the configured staging storefront only. Misconfiguration returns 503 instead of redirecting.
  const target = resolveStorefrontCheckoutUrl(process.env, requestHost(req), 'course')
  if (!target.ok) {
    console.error(`[lms-checkout] storefront redirect refused: ${target.error}`)
    return NextResponse.json({ error: 'Checkout is temporarily unavailable. Please try again later.' }, { status: 503 })
  }
  return NextResponse.json(
    { error: 'This course is sold on the Peregrine Academy storefront.', redirect_to: target.url },
    { status: 409 },
  )
}

export async function POST(req: Request) {
  const peek = await req.clone().json().catch(() => null) as { course_id?: string } | null
  const redirect = storefrontRedirect(req, peek?.course_id?.trim())
  if (redirect) return redirect

  // Previews currently inherit production Razorpay and Supabase settings: never take payments on a
  // deployment that is not production and not isolated.
  const isolation = checkLmsIsolation(process.env, requestHost(req))
  if (!isolation.ok) {
    console.error(`[lms-checkout] direct checkout refused on this deployment: ${isolation.error}`)
    return NextResponse.json({ error: 'Checkout is temporarily unavailable. Please try again later.' }, { status: 503 })
  }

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
  const courseId = body.course_id?.trim()
  const couponCode = body.coupon_code?.trim() || null
  if (!courseId) {
    return NextResponse.json({ error: 'Missing course_id.' }, { status: 400 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })
  }

  const { data: course, error: courseErr } = await supabase
    .from('courses')
    .select('id, title, price, discount_percent')
    .eq('id', courseId)
    .single()
  if (courseErr || !course) {
    return NextResponse.json({ error: 'Course not found.' }, { status: 404 })
  }

  const price = Number((course as { price?: number }).price ?? 0)
  const discount = Number((course as { discount_percent?: number }).discount_percent ?? 0)
  const baseFinal = finalPrice({ price, discount_percent: discount })
  if (baseFinal <= 0) {
    return NextResponse.json({ error: 'Course is free.' }, { status: 400 })
  }
  const originalPaise = amountInPaise({ price, discount_percent: discount })

  let amount = originalPaise
  let discountPaise = 0
  let couponId: string | null = null
  let appliedCouponCode: string | null = null

  const adminGate = requireAdminApi()
  if (!adminGate.ok) return adminGate.response
  const admin = adminGate.admin

  if (couponCode) {
    const result = await validateCouponForCourse({
      supabase: admin,
      code: couponCode,
      course: course as CourseRow,
      userId: user.id,
    })
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status })
    }
    amount = result.finalPaise
    discountPaise = result.discountPaise
    couponId = result.coupon.id
    appliedCouponCode = result.coupon.code
    if (amount <= 0) {
      return NextResponse.json(
        { error: 'Coupon makes course free; cannot start payment.' },
        { status: 400 },
      )
    }
  }

  const auth = Buffer.from(`${credentials.keyId}:${credentials.keySecret}`).toString('base64')
  const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount,
      currency: 'INR',
      notes: {
        course_id: courseId,
        user_id: user.id,
        ...(appliedCouponCode ? { coupon_code: appliedCouponCode } : {}),
      },
    }),
  })

  if (!rzpRes.ok) {
    const text = await rzpRes.text().catch(() => '')
    return NextResponse.json(
      { error: 'Razorpay order create failed.', detail: text },
      { status: 502 },
    )
  }

  const rzpJson = (await rzpRes.json()) as { id?: string; amount?: number; currency?: string }
  if (!rzpJson.id) {
    return NextResponse.json({ error: 'Razorpay returned no order id.' }, { status: 502 })
  }
  if (Number(rzpJson.amount) !== amount || rzpJson.currency !== 'INR') {
    console.error('[razorpay-order] gateway order did not match the local quote', {
      order_id: rzpJson.id,
      expected_amount: amount,
      gateway_amount: rzpJson.amount,
      gateway_currency: rzpJson.currency,
    })
    return NextResponse.json({ error: 'Payment gateway order did not match the checkout amount.' }, { status: 502 })
  }

  const { error: ledgerError } = await admin.from('course_payments').insert({
    user_id: user.id,
    course_id: courseId,
    razorpay_order_id: rzpJson.id,
    amount_paise: amount,
    original_amount_paise: originalPaise,
    discount_paise: discountPaise,
    coupon_id: couponId,
    currency: 'INR',
    status: 'created',
  })
  if (ledgerError) {
    console.error('[razorpay-order] local order ledger insert failed', {
      order_id: rzpJson.id,
      error: ledgerError.message,
    })
    return NextResponse.json({ error: 'Could not prepare your payment order.' }, { status: 500 })
  }

  return NextResponse.json({
    order_id: rzpJson.id,
    amount: rzpJson.amount ?? amount,
    currency: rzpJson.currency ?? 'INR',
    key_id: credentials.keyId,
    discount_paise: discountPaise,
    original_paise: originalPaise,
  })
}
