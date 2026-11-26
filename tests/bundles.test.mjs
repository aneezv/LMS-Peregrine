import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import {
  BundleConfigError,
  computeBundleQuote,
  createBundleHandoffToken,
  hasValidRazorpaySignature,
  hasValidRazorpayWebhookSignature,
  matchesCoursePayment,
  matchesBundlePayment,
  publicBundleConfig,
  razorpayKeyMatchesStage,
  readBundleConfig,
  readerRequestCanonical,
  verifyBundleHandoffToken,
} from '../src/lib/bundles.ts'

const SECRET = 'test-handoff-secret-that-is-at-least-32-characters'
const BASE_ENV = {
  BUNDLE_SLUG: 'spoken-emirati-complete',
  BUNDLE_COURSE_ID: '23c9297a-a4c2-4237-baa7-244646de1662',
  BUNDLE_PRICE_PAISE: '359900',
  BUNDLE_COURSE_VALUE_PAISE: '349900',
  BUNDLE_BOOK_VALUE_PAISE: '14900',
  BUNDLE_MINIMUM_PAISE: '10000',
  BUNDLE_READER_BASE_URL: 'https://arabic.example.test',
  BUNDLE_HANDOFF_SECRET: SECRET,
  BUNDLE_SALES_ENABLED: 'true',
  BUNDLE_READER_ENABLED: 'true',
}

test('bundle config validates required env and hides secrets from public config', () => {
  const config = readBundleConfig(BASE_ENV)
  assert.equal(config.pricePaise, 359900)
  assert.equal(config.currency, 'INR')
  const publicConfig = publicBundleConfig(config)
  assert.equal('handoffSecret' in publicConfig, false)
  assert.equal('courseId' in publicConfig, false)
  assert.equal(publicConfig.pricePaise, 359900)
})

test('bundle config strips quoted values shared with the reader deployment', () => {
  const config = readBundleConfig({
    ...BASE_ENV,
    BUNDLE_HANDOFF_SECRET: `"${SECRET}"`,
    BUNDLE_READER_BASE_URL: '"https://arabic.example.test"',
  })
  assert.equal(config.handoffSecret, SECRET)
  assert.equal(config.readerBaseUrl, 'https://arabic.example.test')
})

test('bundle config rejects an invalid minimum, price above components, and missing secret', () => {
  assert.throws(
    () => readBundleConfig({ ...BASE_ENV, BUNDLE_MINIMUM_PAISE: '359900' }),
    (error) => error instanceof BundleConfigError && error.code === 'BUNDLE_INVALID_ENV',
  )
  assert.throws(
    () => readBundleConfig({ ...BASE_ENV, BUNDLE_PRICE_PAISE: '999999' }),
    (error) => error instanceof BundleConfigError && error.code === 'BUNDLE_INVALID_ENV',
  )
  assert.throws(
    () => readBundleConfig({ ...BASE_ENV, BUNDLE_HANDOFF_SECRET: 'short' }),
    (error) => error instanceof BundleConfigError && error.code === 'BUNDLE_MISSING_ENV',
  )
  assert.throws(
    () => readBundleConfig({ ...BASE_ENV, BUNDLE_READER_BASE_URL: 'http://arabic.example.test' }),
    (error) => error instanceof BundleConfigError && error.code === 'BUNDLE_INVALID_ENV',
  )
})

test('quote credits paid course and book purchases without going below the minimum', () => {
  const partial = computeBundleQuote({
    pricePaise: 359900,
    courseValuePaise: 349900,
    bookValuePaise: 14900,
    coursePaidPaise: 100000,
    bookPaid: true,
    minimumPaise: 10000,
  })
  assert.equal(partial.courseCreditPaise, 100000)
  assert.equal(partial.bookCreditPaise, 14900)
  assert.equal(partial.totalCreditPaise, 114900)
  assert.equal(partial.amountPaise, 245000)
  assert.equal(partial.usesCourseCredit, true)
  assert.equal(partial.usesBookCredit, true)

  const capped = computeBundleQuote({
    pricePaise: 359900,
    courseValuePaise: 349900,
    bookValuePaise: 14900,
    coursePaidPaise: 900000,
    bookPaid: true,
    minimumPaise: 10000,
  })
  assert.equal(capped.courseCreditPaise, 349900)
  assert.equal(capped.bookCreditPaise, 0)
  assert.equal(capped.amountPaise, 10000)

  const none = computeBundleQuote({
    pricePaise: 359900,
    courseValuePaise: 349900,
    bookValuePaise: 14900,
    minimumPaise: 10000,
  })
  assert.equal(none.totalCreditPaise, 0)
  assert.equal(none.amountPaise, 359900)
})

test('Razorpay order and webhook signatures are validated with timing-safe comparison', () => {
  const keySecret = 'rzp_test_secret'
  const orderId = 'order_test_1'
  const paymentId = 'pay_test_1'
  const signature = crypto
    .createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex')
  assert.equal(hasValidRazorpaySignature(orderId, paymentId, signature, keySecret), true)
  assert.equal(hasValidRazorpaySignature(orderId, 'pay_other', signature, keySecret), false)
  assert.equal(hasValidRazorpaySignature(orderId, paymentId, 'zz', keySecret), false)

  const rawBody = JSON.stringify({ event: 'payment.captured' })
  const webhookSignature = crypto.createHmac('sha256', 'webhook_secret').update(rawBody).digest('hex')
  assert.equal(hasValidRazorpayWebhookSignature(rawBody, webhookSignature, 'webhook_secret'), true)
  assert.equal(hasValidRazorpayWebhookSignature(rawBody, '0'.repeat(64), 'webhook_secret'), false)
})

test('bundle payment matching requires exact amount, user, order, and captured status', () => {
  const order = {
    id: 'order_1',
    amount: 359900,
    currency: 'INR',
    notes: { bundle_order_id: 'bundle_1', user_id: 'user_1' },
  }
  const payment = {
    id: 'pay_1',
    order_id: 'order_1',
    amount: 359900,
    currency: 'INR',
    status: 'captured',
  }
  const base = {
    order,
    payment,
    expectedOrderId: 'order_1',
    expectedPaymentId: 'pay_1',
    expectedAmountPaise: 359900,
    expectedUserId: 'user_1',
    expectedBundleOrderId: 'bundle_1',
  }
  assert.equal(matchesBundlePayment(base), true)
  assert.equal(matchesBundlePayment({ ...base, expectedAmountPaise: 359800 }), false)
  assert.equal(matchesBundlePayment({ ...base, expectedUserId: 'user_2' }), false)
  assert.equal(matchesBundlePayment({ ...base, payment: { ...payment, status: 'authorized' } }), false)
})

test('standalone course payment matching binds captured payment to exact order, user, course, amount and currency', () => {
  const input = {
    order: {
      id: 'order_paid',
      amount: 149900,
      currency: 'INR',
      status: 'paid',
      notes: { user_id: 'user_1', course_id: 'course_1' },
    },
    payment: {
      id: 'pay_captured',
      order_id: 'order_paid',
      amount: 149900,
      currency: 'INR',
      status: 'captured',
    },
    expectedOrderId: 'order_paid',
    expectedPaymentId: 'pay_captured',
    expectedAmountPaise: 149900,
    expectedCurrency: 'INR',
    expectedUserId: 'user_1',
    expectedCourseId: 'course_1',
  }

  assert.equal(matchesCoursePayment(input), true)
  assert.equal(matchesCoursePayment({ ...input, expectedAmountPaise: 49900 }), false)
  assert.equal(matchesCoursePayment({ ...input, expectedCourseId: 'course_other' }), false)
  assert.equal(matchesCoursePayment({ ...input, expectedUserId: 'user_other' }), false)
  assert.equal(matchesCoursePayment({
    ...input,
    payment: { ...input.payment, status: 'authorized' },
  }), false)
})

test('Razorpay API key prefixes must match production or non-production stage', () => {
  assert.equal(razorpayKeyMatchesStage('rzp_live_example', 'production'), true)
  assert.equal(razorpayKeyMatchesStage('rzp_test_example', 'production'), false)
  assert.equal(razorpayKeyMatchesStage('rzp_test_example', 'preview'), true)
  assert.equal(razorpayKeyMatchesStage('rzp_live_example', 'development'), false)
})

test('bundle handoff is signed, user/order bound, and expires', () => {
  const now = 1_700_000_000_000
  const handoff = createBundleHandoffToken({
    orderId: 'order_1',
    userId: 'user_1',
    email: ' Student@Example.Test ',
    secret: SECRET,
    ttlSeconds: 60,
    now,
  })
  const payload = verifyBundleHandoffToken({ token: handoff.token, secret: SECRET, now })
  assert.equal(payload.order_id, 'order_1')
  assert.equal(payload.sub, 'user_1')
  assert.equal(payload.email, 'student@example.test')
  assert.equal(payload.aud, 'khaliji-reader')
  assert.equal(handoff.expiresAt, new Date(now + 60_000).toISOString())

  assert.throws(() =>
    verifyBundleHandoffToken({ token: handoff.token, secret: 'other-secret-that-is-at-least-32-characters', now }),
  )
  assert.throws(() =>
    verifyBundleHandoffToken({ token: handoff.token, secret: SECRET, now: now + 61_000 }),
  )
  assert.throws(() =>
    createBundleHandoffToken({
      orderId: 'order_1',
      userId: 'user_1',
      email: 'not-an-email',
      secret: SECRET,
    }),
  )
})

test('reader request canonical form matches the reader contract', () => {
  assert.equal(
    readerRequestCanonical({
      timestamp: '1700000000',
      action: 'grant',
      orderId: 'order_1',
      lmsUserId: 'user_1',
      email: ' Student@Example.Test ',
      productKey: 'khaliji-book',
    }),
    '1700000000\ngrant\norder_1\nuser_1\nstudent@example.test\nkhaliji-book',
  )
})
