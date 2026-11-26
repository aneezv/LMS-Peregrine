import type { SupabaseClient } from '@supabase/supabase-js'
import {
  type BundleConfig,
  type BundleQuote,
  BundleConfigError,
  bundleReaderUrl,
  computeBundleQuote,
  createBundleHandoffToken,
  isValidEmail,
  razorpayKeyMatchesStage,
  matchesBundlePayment,
  normalizeEmail,
  readerRequestHeaders,
  type RazorpayOrderDetails,
  type RazorpayPaymentDetails,
} from '@/lib/bundles'

export type BundleOrderStatus =
  | 'created'
  | 'paid'
  | 'partially_fulfilled'
  | 'fulfilled'
  | 'failed'
  | 'cancelled'
  | 'refunded'
  | 'chargeback'

export type ReaderGrantStatus = 'pending' | 'granted' | 'failed' | 'revoked'

export type BundleOrderRow = {
  id: string
  user_id: string
  bundle_slug: string
  course_id: string
  contact_email: string
  currency: string
  list_paise: number
  amount_paise: number
  course_value_paise: number
  book_value_paise: number
  course_credit_paise: number
  book_credit_paise: number
  course_credit_source: string | null
  book_credit_source: string | null
  status: BundleOrderStatus
  razorpay_order_id: string | null
  razorpay_payment_id: string | null
  razorpay_signature: string | null
  reader_email: string
  reader_grant_status: ReaderGrantStatus
  reader_entitlement_ref: string | null
  enrollment_granted_by_bundle: boolean
  refunded_amount_paise: number
  last_error: string | null
  revocation_reason: string | null
  paid_at: string | null
  fulfilled_at: string | null
  revoked_at: string | null
  created_at: string
  updated_at: string
}

type BundleUser = {
  id: string
  email?: string | null
  email_confirmed_at?: string | null
}

export type BundleQuoteResult = {
  quote: BundleQuote
  coursePaidPaise: number
  bookPaid: boolean
  bookCreditUnavailable: boolean
}

export function isBundleEmailConfirmed(user: BundleUser): boolean {
  return Boolean(user.email_confirmed_at && isValidEmail(user.email ?? ''))
}

export async function getCoursePaidPaise(
  admin: SupabaseClient,
  userId: string,
  courseId: string,
): Promise<number> {
  const { data, error } = await admin
    .from('course_payments')
    .select('amount_paise')
    .eq('user_id', userId)
    .eq('course_id', courseId)
    .eq('status', 'paid')
    .order('amount_paise', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(`Could not read course purchases: ${error.message}`)
  return Math.max(0, Number(data?.amount_paise ?? 0))
}

export async function getPaidBundleOrder(
  admin: SupabaseClient,
  userId: string,
  bundleSlug?: string,
): Promise<BundleOrderRow | null> {
  let query = admin
    .from('bundle_orders')
    .select('*')
    .eq('user_id', userId)
    .in('status', ['paid', 'partially_fulfilled', 'fulfilled'])
  if (bundleSlug) query = query.eq('bundle_slug', bundleSlug)
  const { data, error } = await query
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(`Could not read bundle purchases: ${error.message}`)
  return (data as BundleOrderRow | null) ?? null
}

export async function checkReaderBookEligibility({
  config,
  user,
}: {
  config: BundleConfig
  user: BundleUser
}): Promise<{ ok: boolean; bookPaid: boolean; error?: string }> {
  if (!config.readerEnabled || !isBundleEmailConfirmed(user) || !user.email) {
    return { ok: false, bookPaid: false, error: 'Reader eligibility unavailable.' }
  }

  const email = normalizeEmail(user.email)
  const headers = readerRequestHeaders({
    secret: config.handoffSecret,
    action: 'eligibility',
    orderId: '',
    lmsUserId: user.id,
    email,
    productKey: config.readerProductKey,
  })

  try {
    const response = await fetch(bundleReaderUrl(config, '/api/bundle-eligibility'), {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, lms_user_id: user.id }),
      signal: AbortSignal.timeout(config.timeoutMs),
      cache: 'no-store',
    })
    const json = (await response.json().catch(() => null)) as
      | { ok?: boolean; book_paid?: boolean; error?: string }
      | null
    if (!response.ok || json?.ok !== true) {
      return { ok: false, bookPaid: false, error: json?.error ?? 'Reader eligibility check failed.' }
    }
    return { ok: true, bookPaid: json.book_paid === true }
  } catch (error) {
    return {
      ok: false,
      bookPaid: false,
      error: error instanceof Error ? error.message : 'Reader eligibility check failed.',
    }
  }
}

export async function quoteBundleForUser({
  admin,
  config,
  user,
}: {
  admin: SupabaseClient
  config: BundleConfig
  user: BundleUser
}): Promise<BundleQuoteResult> {
  const [coursePaidPaise, eligibility] = await Promise.all([
    getCoursePaidPaise(admin, user.id, config.courseId),
    checkReaderBookEligibility({ config, user }),
  ])

  return {
    quote: computeBundleQuote({
      pricePaise: config.pricePaise,
      courseValuePaise: config.courseValuePaise,
      bookValuePaise: config.bookValuePaise,
      coursePaidPaise,
      bookPaid: eligibility.bookPaid,
      minimumPaise: config.minimumPaise,
    }),
    coursePaidPaise,
    bookPaid: eligibility.bookPaid,
    bookCreditUnavailable: config.readerEnabled && !eligibility.ok,
  }
}

export async function callReaderGrant({
  config,
  order,
}: {
  config: BundleConfig
  order: BundleOrderRow
}): Promise<{ ok: true; entitlementId: string | null } | { ok: false; error: string }> {
  if (!config.readerEnabled) {
    return { ok: false, error: 'Reader integration is disabled.' }
  }
  const headers = readerRequestHeaders({
    secret: config.handoffSecret,
    action: 'grant',
    orderId: order.id,
    lmsUserId: order.user_id,
    email: order.reader_email,
    productKey: config.readerProductKey,
  })

  try {
    const response = await fetch(bundleReaderUrl(config, '/api/bundle-grant'), {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: order.id,
        lms_user_id: order.user_id,
        email: order.reader_email,
        product_key: config.readerProductKey,
      }),
      signal: AbortSignal.timeout(config.timeoutMs),
      cache: 'no-store',
    })
    const json = (await response.json().catch(() => null)) as
      | { ok?: boolean; entitlement_id?: string | null; error?: string }
      | null
    if (!response.ok || json?.ok !== true) {
      return { ok: false, error: json?.error ?? `Reader grant failed (${response.status}).` }
    }
    return { ok: true, entitlementId: json.entitlement_id ?? null }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Reader grant failed.',
    }
  }
}

export async function grantReaderForOrder({
  admin,
  config,
  order,
}: {
  admin: SupabaseClient
  config: BundleConfig
  order: BundleOrderRow
}): Promise<BundleOrderRow> {
  if (
    order.status === 'refunded' ||
    order.status === 'chargeback' ||
    order.reader_grant_status === 'revoked'
  ) {
    return order
  }
  if (order.reader_grant_status === 'granted' && order.reader_entitlement_ref) {
    return order
  }

  const result = await callReaderGrant({ config, order })
  if (result.ok) {
    const { data, error } = await admin.rpc('bundle_mark_reader_result', {
      p_order_id: order.id,
      p_status: 'granted',
      p_entitlement_ref: result.entitlementId,
      p_error: null,
    })
    if (error) throw new Error(`Could not record reader grant: ${error.message}`)
    return data as BundleOrderRow
  }

  const { data, error } = await admin.rpc('bundle_mark_reader_result', {
    p_order_id: order.id,
    p_status: 'failed',
    p_entitlement_ref: null,
    p_error: result.error.slice(0, 1000),
  })
  if (error) throw new Error(`Could not record reader failure: ${error.message}`)
  return data as BundleOrderRow
}

export async function revokeReaderForOrder({
  config,
  order,
  reason,
}: {
  config: BundleConfig
  order: BundleOrderRow
  reason: string
}): Promise<{ ok: boolean; error?: string }> {
  if (!config.readerBaseUrl || !config.handoffSecret) {
    return { ok: false, error: 'Reader integration is not configured for revocation.' }
  }

  const headers = readerRequestHeaders({
    secret: config.handoffSecret,
    action: 'revoke',
    orderId: order.id,
    lmsUserId: order.user_id,
    email: order.reader_email,
    productKey: config.readerProductKey,
  })

  try {
    const response = await fetch(bundleReaderUrl(config, '/api/bundle-revoke'), {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: order.id,
        lms_user_id: order.user_id,
        email: order.reader_email,
        product_key: config.readerProductKey,
        reason: reason.slice(0, 500),
      }),
      signal: AbortSignal.timeout(config.timeoutMs),
      cache: 'no-store',
    })
    const json = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null
    if (!response.ok || json?.ok !== true) {
      return { ok: false, error: json?.error ?? `Reader revoke failed (${response.status}).` }
    }
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Reader revoke failed.' }
  }
}

export function handoffForOrder(config: BundleConfig, order: BundleOrderRow) {
  if (!config.handoffSecret) {
    throw new BundleConfigError('BUNDLE_HANDOFF_SECRET is not configured.', 'BUNDLE_MISSING_ENV')
  }
  return createBundleHandoffToken({
    orderId: order.id,
    userId: order.user_id,
    email: order.reader_email,
    secret: config.handoffSecret,
  })
}

export function readerClaimUrl(config: BundleConfig, order: BundleOrderRow): string | null {
  if (!config.readerBaseUrl || !config.handoffSecret) return null
  const handoff = handoffForOrder(config, order)
  return `${bundleReaderUrl(config, '/claim')}?token=${encodeURIComponent(handoff.token)}`
}

export function readerLoginUrl(config: BundleConfig): string | null {
  if (!config.readerBaseUrl) return null
  return bundleReaderUrl(config, '/')
}

export function readerAppUrl(config: BundleConfig): string | null {
  if (!config.readerBaseUrl) return null
  return bundleReaderUrl(config, '/read')
}

export async function recordAdminAction(
  admin: SupabaseClient,
  {
    orderId,
    actorId,
    action,
    detail,
  }: {
    orderId: string
    actorId: string
    action: string
    detail?: Record<string, unknown>
  },
): Promise<void> {
  await admin.from('bundle_admin_actions').insert({
    order_id: orderId,
    actor_id: actorId,
    action,
    detail: detail ?? null,
  })
}

export type RazorpayCredentials = { keyId: string; keySecret: string }

export function razorpayCredentials(env: NodeJS.ProcessEnv = process.env): RazorpayCredentials | null {
  const keyId = (env.RAZORPAY_KEY_ID || env.NEXT_PUBLIC_RAZORPAY_KEY_ID || '').trim()
  const keySecret = (env.RAZORPAY_KEY_SECRET || '').trim()
  if (!keyId || !keySecret) return null
  const deploymentStage = env.VERCEL_ENV || env.CONTEXT || env.NODE_ENV || 'development'
  if (!razorpayKeyMatchesStage(keyId, deploymentStage)) {
    return null
  }
  return { keyId, keySecret }
}

async function razorpayFetch<T>(path: string, credentials: RazorpayCredentials): Promise<T> {
  const auth = Buffer.from(`${credentials.keyId}:${credentials.keySecret}`).toString('base64')
  const response = await fetch(`https://api.razorpay.com/v1${path}`, {
    headers: { Authorization: `Basic ${auth}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(`Razorpay ${path} failed (${response.status}): ${body.slice(0, 300)}`)
  }
  return (await response.json()) as T
}

export function fetchRazorpayOrder(orderId: string, credentials: RazorpayCredentials) {
  return razorpayFetch<RazorpayOrderDetails>(`/orders/${encodeURIComponent(orderId)}`, credentials)
}

export function fetchRazorpayPayment(paymentId: string, credentials: RazorpayCredentials) {
  return razorpayFetch<RazorpayPaymentDetails>(`/payments/${encodeURIComponent(paymentId)}`, credentials)
}

export async function verifyRazorpayBundlePayment({
  order,
  paymentId,
  credentials,
}: {
  order: BundleOrderRow
  paymentId: string
  credentials: RazorpayCredentials
}): Promise<{ ok: true; payment: RazorpayPaymentDetails } | { ok: false; error: string }> {
  if (!order.razorpay_order_id) return { ok: false, error: 'Order has no Razorpay order id.' }

  try {
    const [remoteOrder, remotePayment] = await Promise.all([
      fetchRazorpayOrder(order.razorpay_order_id, credentials),
      fetchRazorpayPayment(paymentId, credentials),
    ])
    if (
      !matchesBundlePayment({
        order: remoteOrder,
        payment: remotePayment,
        expectedOrderId: order.razorpay_order_id,
        expectedPaymentId: paymentId,
        expectedAmountPaise: order.amount_paise,
        expectedUserId: order.user_id,
        expectedBundleOrderId: order.id,
      })
    ) {
      return { ok: false, error: 'Razorpay order or payment does not match the bundle order.' }
    }
    return { ok: true, payment: remotePayment }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Razorpay verification failed.' }
  }
}

export async function recordBundleEvent(
  admin: SupabaseClient,
  {
    eventId,
    eventType,
    orderId,
    payload,
    error,
  }: {
    eventId: string
    eventType: string
    orderId: string | null
    payload: Record<string, unknown>
    error?: string | null
  },
): Promise<{ inserted: boolean }> {
  const processedAt = new Date().toISOString()
  const { error: insertError } = await admin.from('bundle_payment_events').insert({
    razorpay_event_id: eventId,
    event_type: eventType,
    order_id: orderId,
    payload,
    error: error ?? null,
    processed_at: processedAt,
  })
  if (!insertError) return { inserted: true }
  if (insertError.code !== '23505') {
    throw new Error(`Could not record bundle event: ${insertError.message}`)
  }

  const update: Record<string, unknown> = {
    error: error ?? null,
    processed_at: processedAt,
  }
  if (orderId) update.order_id = orderId
  const { error: updateError } = await admin
    .from('bundle_payment_events')
    .update(update)
    .eq('razorpay_event_id', eventId)
  if (updateError) {
    throw new Error(`Could not update bundle event: ${updateError.message}`)
  }
  return { inserted: false }
}
