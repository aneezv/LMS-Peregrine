import crypto from 'node:crypto'

export const BUNDLE_CURRENCY = 'INR' as const
export const BUNDLE_HANDOFF_AUDIENCE = 'khaliji-reader' as const

export type BundleConfig = {
  slug: string
  title: string
  courseId: string
  pricePaise: number
  courseValuePaise: number
  bookValuePaise: number
  minimumPaise: number
  currency: typeof BUNDLE_CURRENCY
  readerBaseUrl: string
  readerProductKey: string
  handoffSecret: string
  salesEnabled: boolean
  readerEnabled: boolean
  timeoutMs: number
}

export class BundleConfigError extends Error {
  readonly code: string

  constructor(message: string, code = 'BUNDLE_CONFIG_ERROR') {
    super(message)
    this.name = 'BundleConfigError'
    this.code = code
  }
}

type Env = Record<string, string | undefined>

function envValue(env: Env, key: string): string {
  return (env[key] ?? '').trim().replace(/^["']|["']$/g, '').trim()
}

function parseInteger(env: Env, key: string, fallback?: number): number {
  const raw = envValue(env, key)
  if (!raw) {
    if (fallback !== undefined) return fallback
    throw new BundleConfigError(`Missing ${key}.`, 'BUNDLE_MISSING_ENV')
  }
  if (!/^\d+$/.test(raw)) {
    throw new BundleConfigError(`${key} must be a positive integer in paise.`, 'BUNDLE_INVALID_ENV')
  }
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new BundleConfigError(`${key} must be a positive safe integer in paise.`, 'BUNDLE_INVALID_ENV')
  }
  return value
}

function normaliseBaseUrl(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new BundleConfigError('BUNDLE_READER_BASE_URL must be a valid URL.', 'BUNDLE_INVALID_ENV')
  }
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (url.protocol !== 'https:' && !(isLocal && url.protocol === 'http:')) {
    throw new BundleConfigError('BUNDLE_READER_BASE_URL must use HTTPS.', 'BUNDLE_INVALID_ENV')
  }
  return url.origin
}

export function readBundleConfig(env: Env = process.env): BundleConfig {
  const slug = envValue(env, 'BUNDLE_SLUG') || 'spoken-emirati-complete'
  if (!/^[a-z0-9][a-z0-9-]{2,80}$/.test(slug)) {
    throw new BundleConfigError('BUNDLE_SLUG is invalid.', 'BUNDLE_INVALID_ENV')
  }

  const courseId = envValue(env, 'BUNDLE_COURSE_ID')
  if (!courseId) {
    throw new BundleConfigError('Missing BUNDLE_COURSE_ID.', 'BUNDLE_MISSING_ENV')
  }

  const pricePaise = parseInteger(env, 'BUNDLE_PRICE_PAISE')
  const courseValuePaise = parseInteger(env, 'BUNDLE_COURSE_VALUE_PAISE')
  const bookValuePaise = parseInteger(env, 'BUNDLE_BOOK_VALUE_PAISE')
  const minimumPaise = parseInteger(env, 'BUNDLE_MINIMUM_PAISE', 100)
  if (minimumPaise >= pricePaise) {
    throw new BundleConfigError('BUNDLE_MINIMUM_PAISE must be less than BUNDLE_PRICE_PAISE.', 'BUNDLE_INVALID_ENV')
  }
  if (pricePaise > courseValuePaise + bookValuePaise) {
    throw new BundleConfigError('Bundle price exceeds the sum of its component values.', 'BUNDLE_INVALID_ENV')
  }

  const salesEnabled = envValue(env, 'BUNDLE_SALES_ENABLED') === 'true'
  const readerEnabled = envValue(env, 'BUNDLE_READER_ENABLED') === 'true'
  const readerBaseUrl = envValue(env, 'BUNDLE_READER_BASE_URL')
  const handoffSecret = envValue(env, 'BUNDLE_HANDOFF_SECRET')
  const timeoutRaw = envValue(env, 'BUNDLE_READER_TIMEOUT_MS') || '10000'
  if (!/^\d+$/.test(timeoutRaw)) {
    throw new BundleConfigError('BUNDLE_READER_TIMEOUT_MS must be an integer.', 'BUNDLE_INVALID_ENV')
  }
  const timeoutMs = Math.min(30000, Math.max(1000, Number(timeoutRaw)))

  if ((salesEnabled || readerEnabled) && !readerBaseUrl) {
    throw new BundleConfigError('Missing BUNDLE_READER_BASE_URL.', 'BUNDLE_MISSING_ENV')
  }
  if ((salesEnabled || readerEnabled) && handoffSecret.length < 32) {
    throw new BundleConfigError('BUNDLE_HANDOFF_SECRET must be at least 32 characters.', 'BUNDLE_MISSING_ENV')
  }

  return {
    slug,
    title: envValue(env, 'BUNDLE_TITLE') || 'Spoken Emirati Arabic + Digital Book',
    courseId,
    pricePaise,
    courseValuePaise,
    bookValuePaise,
    minimumPaise,
    currency: BUNDLE_CURRENCY,
    readerBaseUrl: readerBaseUrl ? normaliseBaseUrl(readerBaseUrl) : '',
    readerProductKey: envValue(env, 'BUNDLE_READER_PRODUCT_KEY') || 'khaliji-book',
    handoffSecret,
    salesEnabled,
    readerEnabled,
    timeoutMs,
  }
}

export function publicBundleConfig(config: BundleConfig) {
  return {
    slug: config.slug,
    title: config.title,
    currency: config.currency,
    pricePaise: config.pricePaise,
    courseValuePaise: config.courseValuePaise,
    bookValuePaise: config.bookValuePaise,
    minimumPaise: config.minimumPaise,
    salesEnabled: config.salesEnabled,
    readerEnabled: config.readerEnabled,
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

export function isValidEmail(email: string): boolean {
  const normalized = normalizeEmail(email)
  return normalized.length > 3 && normalized.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
}

export type BundleQuote = {
  listPaise: number
  courseCreditPaise: number
  bookCreditPaise: number
  totalCreditPaise: number
  amountPaise: number
  usesCourseCredit: boolean
  usesBookCredit: boolean
}

export function computeBundleQuote({
  pricePaise,
  courseValuePaise,
  bookValuePaise,
  coursePaidPaise = 0,
  bookPaid = false,
  minimumPaise = 100,
}: {
  pricePaise: number
  courseValuePaise: number
  bookValuePaise: number
  coursePaidPaise?: number
  bookPaid?: boolean
  minimumPaise?: number
}): BundleQuote {
  const list = Math.max(1, Math.round(pricePaise))
  const floor = Math.max(0, Math.min(Math.round(minimumPaise), list - 1))
  const maxDiscount = list - floor
  const paid = Math.max(0, Math.round(coursePaidPaise))

  const courseCredit = Math.min(
    Math.max(0, Math.round(courseValuePaise)),
    paid,
    maxDiscount,
  )
  const remaining = maxDiscount - courseCredit
  const bookCredit = bookPaid
    ? Math.min(Math.max(0, Math.round(bookValuePaise)), remaining)
    : 0

  const totalCredit = courseCredit + bookCredit
  return {
    listPaise: list,
    courseCreditPaise: courseCredit,
    bookCreditPaise: bookCredit,
    totalCreditPaise: totalCredit,
    amountPaise: list - totalCredit,
    usesCourseCredit: courseCredit > 0,
    usesBookCredit: bookCredit > 0,
  }
}

type HandoffPayload = {
  v: 1
  aud: typeof BUNDLE_HANDOFF_AUDIENCE
  sub: string
  order_id: string
  email: string
  jti: string
  iat: number
  exp: number
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url')
}

function hmacHex(secret: string, value: string): string {
  return crypto.createHmac('sha256', secret).update(value).digest('hex')
}

function safeEqualHex(expectedHex: string, receivedHex: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(expectedHex) || !/^[a-f0-9]{64}$/i.test(receivedHex)) return false
  const expected = Buffer.from(expectedHex, 'hex')
  const received = Buffer.from(receivedHex, 'hex')
  return expected.length === received.length && crypto.timingSafeEqual(expected, received)
}

export type BundleHandoff = {
  token: string
  jti: string
  expiresAt: string
}

export function createBundleHandoffToken({
  orderId,
  userId,
  email,
  secret,
  ttlSeconds = 900,
  now = Date.now(),
}: {
  orderId: string
  userId: string
  email: string
  secret: string
  ttlSeconds?: number
  now?: number
}): BundleHandoff {
  if (secret.length < 32) throw new BundleConfigError('Handoff secret is too short.', 'BUNDLE_MISSING_ENV')
  if (!isValidEmail(email)) throw new BundleConfigError('A valid email is required for handoff.', 'BUNDLE_INVALID_EMAIL')

  const iat = Math.floor(now / 1000)
  const exp = iat + Math.max(60, Math.min(3600, Math.floor(ttlSeconds)))
  const payload: HandoffPayload = {
    v: 1,
    aud: BUNDLE_HANDOFF_AUDIENCE,
    sub: userId,
    order_id: orderId,
    email: normalizeEmail(email),
    jti: crypto.randomUUID(),
    iat,
    exp,
  }
  const encoded = base64url(JSON.stringify(payload))
  const signature = hmacHex(secret, encoded)
  return {
    token: `${encoded}.${signature}`,
    jti: payload.jti,
    expiresAt: new Date(exp * 1000).toISOString(),
  }
}

export type VerifiedBundleHandoff = HandoffPayload

export function verifyBundleHandoffToken({
  token,
  secret,
  now = Date.now(),
}: {
  token: string
  secret: string
  now?: number
}): VerifiedBundleHandoff {
  const [encoded, signature, extra] = token.split('.')
  if (!encoded || !signature || extra) {
    throw new BundleConfigError('Invalid handoff token.', 'BUNDLE_INVALID_TOKEN')
  }
  if (!safeEqualHex(hmacHex(secret, encoded), signature)) {
    throw new BundleConfigError('Invalid handoff token signature.', 'BUNDLE_INVALID_TOKEN')
  }

  let payload: HandoffPayload
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as HandoffPayload
  } catch {
    throw new BundleConfigError('Invalid handoff token payload.', 'BUNDLE_INVALID_TOKEN')
  }

  if (
    payload?.v !== 1 ||
    payload.aud !== BUNDLE_HANDOFF_AUDIENCE ||
    typeof payload.sub !== 'string' ||
    typeof payload.order_id !== 'string' ||
    typeof payload.email !== 'string' ||
    typeof payload.jti !== 'string' ||
    typeof payload.iat !== 'number' ||
    typeof payload.exp !== 'number'
  ) {
    throw new BundleConfigError('Invalid handoff token claims.', 'BUNDLE_INVALID_TOKEN')
  }

  const nowSeconds = Math.floor(now / 1000)
  if (payload.exp <= nowSeconds) {
    throw new BundleConfigError('Handoff token has expired.', 'BUNDLE_EXPIRED_TOKEN')
  }
  if (payload.iat > nowSeconds + 60) {
    throw new BundleConfigError('Handoff token is not valid yet.', 'BUNDLE_INVALID_TOKEN')
  }
  return payload
}

export type ReaderAction = 'grant' | 'revoke' | 'eligibility'

export function readerRequestCanonical({
  timestamp,
  action,
  orderId,
  lmsUserId,
  email,
  productKey,
}: {
  timestamp: string
  action: ReaderAction
  orderId: string
  lmsUserId: string
  email: string
  productKey: string
}): string {
  return [
    timestamp,
    action,
    orderId,
    lmsUserId,
    normalizeEmail(email),
    productKey,
  ].join('\n')
}

export function signReaderRequest({
  secret,
  ...fields
}: {
  secret: string
  timestamp: string
  action: ReaderAction
  orderId: string
  lmsUserId: string
  email: string
  productKey: string
}): string {
  return hmacHex(secret, readerRequestCanonical(fields))
}

export function readerRequestHeaders({
  secret,
  action,
  orderId,
  lmsUserId,
  email,
  productKey,
  now = Date.now(),
}: {
  secret: string
  action: ReaderAction
  orderId: string
  lmsUserId: string
  email: string
  productKey: string
  now?: number
}): Record<string, string> {
  const timestamp = String(Math.floor(now / 1000))
  const signature = signReaderRequest({
    secret,
    timestamp,
    action,
    orderId,
    lmsUserId,
    email,
    productKey,
  })
  return {
    'x-bundle-timestamp': timestamp,
    'x-bundle-signature': signature,
  }
}

export function hasValidRazorpaySignature(
  orderId: string,
  paymentId: string,
  signature: string,
  keySecret: string,
): boolean {
  if (!orderId || !paymentId || !keySecret) return false
  return safeEqualHex(hmacHex(keySecret, `${orderId}|${paymentId}`), signature)
}

export function hasValidRazorpayWebhookSignature(
  rawBody: string,
  signature: string,
  webhookSecret: string,
): boolean {
  if (!webhookSecret) return false
  return safeEqualHex(hmacHex(webhookSecret, rawBody), signature)
}

export type RazorpayOrderDetails = {
  id?: string
  amount?: number | string
  currency?: string
  notes?: Record<string, string | number | null> | null
  status?: string
}

export type RazorpayPaymentDetails = {
  id?: string
  order_id?: string | null
  amount?: number | string
  currency?: string
  status?: string
}

export function matchesBundlePayment({
  order,
  payment,
  expectedOrderId,
  expectedPaymentId,
  expectedAmountPaise,
  expectedUserId,
  expectedBundleOrderId,
}: {
  order: RazorpayOrderDetails
  payment: RazorpayPaymentDetails
  expectedOrderId: string
  expectedPaymentId: string
  expectedAmountPaise: number
  expectedUserId: string
  expectedBundleOrderId: string
}): boolean {
  return (
    order.id === expectedOrderId &&
    Number(order.amount) === expectedAmountPaise &&
    order.currency === BUNDLE_CURRENCY &&
    (order.notes?.bundle_order_id === expectedBundleOrderId) &&
    (order.notes?.user_id === expectedUserId) &&
    payment.id === expectedPaymentId &&
    payment.order_id === expectedOrderId &&
    Number(payment.amount) === expectedAmountPaise &&
    payment.currency === BUNDLE_CURRENCY &&
    payment.status === 'captured'
  )
}

export function matchesCoursePayment({
  order,
  payment,
  expectedOrderId,
  expectedPaymentId,
  expectedAmountPaise,
  expectedCurrency,
  expectedUserId,
  expectedCourseId,
}: {
  order: RazorpayOrderDetails
  payment: RazorpayPaymentDetails
  expectedOrderId: string
  expectedPaymentId: string
  expectedAmountPaise: number
  expectedCurrency: string
  expectedUserId: string
  expectedCourseId: string
}): boolean {
  return (
    order.id === expectedOrderId &&
    order.status === 'paid' &&
    Number(order.amount) === expectedAmountPaise &&
    order.currency === expectedCurrency &&
    order.notes?.course_id === expectedCourseId &&
    order.notes?.user_id === expectedUserId &&
    payment.id === expectedPaymentId &&
    payment.order_id === expectedOrderId &&
    Number(payment.amount) === expectedAmountPaise &&
    payment.currency === expectedCurrency &&
    payment.status === 'captured'
  )
}

export function razorpayKeyMatchesStage(keyId: string, deploymentStage: string): boolean {
  return deploymentStage === 'production'
    ? keyId.startsWith('rzp_live_')
    : keyId.startsWith('rzp_test_')
}

export function bundleReaderUrl(config: BundleConfig, path: string): string {
  if (!config.readerBaseUrl) throw new BundleConfigError('Reader URL is not configured.', 'BUNDLE_MISSING_ENV')
  return `${config.readerBaseUrl}${path.startsWith('/') ? path : `/${path}`}`
}
