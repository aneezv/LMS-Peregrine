import assert from 'node:assert/strict'
import test from 'node:test'
import { POST } from '../src/app/api/bundles/enroll/route.ts'

test('POST /api/bundles/enroll rejects missing or invalid bearer token', async () => {
  process.env.LMS_API_KEY = 'storefront_api_key_for_test_only'
  const req = new Request('http://localhost/api/bundles/enroll', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer wrong_token'
    },
    body: JSON.stringify({
      order_id: 'PRGN-TEST-001',
      email: 'student@example.com',
      course_id: '23c9297a-a4c2-4237-baa7-244646de1662'
    })
  })

  const res = await POST(req)
  assert.equal(res.status, 401)
  const data = await res.json()
  assert.equal(data.success, false)
  assert.match(data.error, /Unauthorized/)

  const apiKeyReq = new Request('http://localhost/api/bundles/enroll', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer storefront_api_key_for_test_only',
    },
    body: JSON.stringify({ order_id: 'PRGN-TEST-002' }),
  })
  const apiKeyRes = await POST(apiKeyReq)
  assert.equal(apiKeyRes.status, 400, 'storefront LMS_API_KEY should authenticate server-to-server requests')
  delete process.env.LMS_API_KEY
})

test('POST /api/bundles/enroll rejects missing required fields', async () => {
  process.env.LMS_ENROLLMENT_SECRET = 'correct_lms_enrollment_secret_key_32b_min'

  // Missing email
  const req1 = new Request('http://localhost/api/bundles/enroll', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer correct_lms_enrollment_secret_key_32b_min'
    },
    body: JSON.stringify({
      order_id: 'PRGN-TEST-001',
      course_id: '23c9297a-a4c2-4237-baa7-244646de1662'
    })
  })

  const res1 = await POST(req1)
  assert.equal(res1.status, 400)
  const data1 = await res1.json()
  assert.equal(data1.success, false)
  assert.match(data1.error, /email/)

  // Missing course_id
  const req2 = new Request('http://localhost/api/bundles/enroll', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer correct_lms_enrollment_secret_key_32b_min'
    },
    body: JSON.stringify({
      order_id: 'PRGN-TEST-001',
      email: 'test@example.com'
    })
  })

  const res2 = await POST(req2)
  assert.equal(res2.status, 400)
  const data2 = await res2.json()
  assert.equal(data2.success, false)
  assert.match(data2.error, /course_id/)
})
function enrollRequest(token, body = { order_id: 'PRGN-TEST-002', course_id: '23c9297a-a4c2-4237-baa7-244646de1662' }) {
  return new Request('http://localhost/api/bundles/enroll', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  })
}

test('POST /api/bundles/enroll accepts the storefront LMS_API_KEY (passes auth, then validates body)', async () => {
  const prev = { ...process.env }
  try {
    delete process.env.LMS_ENROLLMENT_SECRET
    process.env.LMS_API_KEY = 'storefront_lms_api_key_value_at_least_32_chars'
    const res = await POST(enrollRequest('storefront_lms_api_key_value_at_least_32_chars'))
    assert.equal(res.status, 400, 'authenticated; rejected only for the missing email')
  } finally {
    process.env = prev
  }
})

test('POST /api/bundles/enroll never accepts a Supabase service-role key as a bearer token', async () => {
  const prev = { ...process.env }
  try {
    delete process.env.LMS_ENROLLMENT_SECRET
    delete process.env.LMS_API_KEY
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service_role_key_must_never_authorize_storefront_calls'
    process.env.LMS_SERVICE_ROLE_KEY = 'lms_service_role_key_must_never_authorize_storefront'
    process.env.NODE_ENV = 'production'
    for (const token of [process.env.SUPABASE_SERVICE_ROLE_KEY, process.env.LMS_SERVICE_ROLE_KEY, 'storefront-development-handoff-secret-key-32b-min']) {
      const res = await POST(enrollRequest(token))
      assert.equal(res.status, 401)
    }
  } finally {
    process.env = prev
  }
})

test('POST /api/bundles/enroll ignores secrets shorter than 32 characters', async () => {
  const prev = { ...process.env }
  try {
    delete process.env.LMS_ENROLLMENT_SECRET
    process.env.LMS_API_KEY = 'short'
    process.env.NODE_ENV = 'production'
    const res = await POST(enrollRequest('short'))
    assert.equal(res.status, 401)
  } finally {
    process.env = prev
  }
})
