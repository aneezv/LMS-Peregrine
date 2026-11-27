import assert from 'node:assert/strict'
import test from 'node:test'
import {
  lmsDeploymentEnvironment,
  resolveStorefrontCheckoutUrl,
  isAllowedStorefrontRedirect,
  checkCallerEnvironment,
  checkLmsIsolation,
} from '../src/lib/deployment-environment.ts'
import { POST as enroll } from '../src/app/api/bundles/enroll/route.ts'

const PROD_SITE = { NEXT_PUBLIC_SITE_URL: 'https://learn.peregrineacademy.in' }
const STAGING_SITE = { NEXT_PUBLIC_SITE_URL: 'https://lms-staging.example.test' }

test('LMS environment is production only on an affirmative production signal', () => {
  assert.equal(lmsDeploymentEnvironment(PROD_SITE, null), 'production')
  assert.equal(lmsDeploymentEnvironment({}, 'learn.peregrineacademy.in'), 'production')
  assert.equal(lmsDeploymentEnvironment({}, 'localhost'), 'staging')
  assert.equal(lmsDeploymentEnvironment({}, null), 'staging')
  assert.equal(lmsDeploymentEnvironment(STAGING_SITE, 'learn.peregrineacademy.in'), 'staging', 'explicit staging site URL wins')
})

test('production LMS sends buyers only to the production storefront, with the product preselected', () => {
  const r = resolveStorefrontCheckoutUrl(PROD_SITE, null, 'course')
  assert.equal(r.ok, true)
  assert.equal(new URL(r.url).hostname, 'www.peregrineacademy.in')
  assert.equal(new URL(r.url).searchParams.get('product'), 'course')
  const bad = resolveStorefrontCheckoutUrl({ ...PROD_SITE, STOREFRONT_CHECKOUT_URL: 'https://staging--site.netlify.app/' }, null, 'course')
  assert.equal(bad.ok, false, 'production must not redirect to a staging storefront')
})

test('staging LMS fails closed: never the production storefront, and nothing when unconfigured', () => {
  assert.equal(resolveStorefrontCheckoutUrl(STAGING_SITE, null, 'course').ok, false, 'unconfigured staging -> no redirect')
  assert.equal(resolveStorefrontCheckoutUrl({ ...STAGING_SITE, STOREFRONT_CHECKOUT_URL: 'https://www.peregrineacademy.in/' }, null, 'course').ok, false)
  assert.equal(resolveStorefrontCheckoutUrl({ ...STAGING_SITE, STOREFRONT_CHECKOUT_URL: 'http://staging.example.test/' }, null, 'course').ok, false, 'https required')
  const ok = resolveStorefrontCheckoutUrl({ ...STAGING_SITE, STOREFRONT_CHECKOUT_URL: 'https://staging--site.netlify.app/#checkout-terminal' }, null, 'course')
  assert.equal(ok.ok, true)
  assert.equal(new URL(ok.url).hostname, 'staging--site.netlify.app')
})

test('client redirect allow-list matches the build environment', () => {
  assert.equal(isAllowedStorefrontRedirect('https://www.peregrineacademy.in/?product=course', undefined, PROD_SITE.NEXT_PUBLIC_SITE_URL), true)
  assert.equal(isAllowedStorefrontRedirect('https://evil.example/', undefined, PROD_SITE.NEXT_PUBLIC_SITE_URL), false)
  assert.equal(isAllowedStorefrontRedirect('https://staging--site.netlify.app/', 'https://staging--site.netlify.app', STAGING_SITE.NEXT_PUBLIC_SITE_URL), true)
  assert.equal(isAllowedStorefrontRedirect('https://www.peregrineacademy.in/', 'https://staging--site.netlify.app', STAGING_SITE.NEXT_PUBLIC_SITE_URL), false, 'staging build never follows a production redirect')
  assert.equal(isAllowedStorefrontRedirect('https://staging--site.netlify.app/', 'https://staging--site.netlify.app', PROD_SITE.NEXT_PUBLIC_SITE_URL), false, 'production build never follows a staging redirect')
})

test('server-to-server caller environment check', () => {
  assert.equal(checkCallerEnvironment('production', null).ok, true, 'legacy production storefront without header')
  assert.equal(checkCallerEnvironment('production', 'production').ok, true)
  assert.equal(checkCallerEnvironment('production', 'staging').ok, false)
  assert.equal(checkCallerEnvironment('staging', 'staging').ok, true)
  assert.equal(checkCallerEnvironment('staging', null).ok, false)
  assert.equal(checkCallerEnvironment('staging', 'production').ok, false)
})

function enrollRequest(host, envHeader) {
  const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer storefront_lms_api_key_value_at_least_32_chars', host }
  if (envHeader) headers['X-Peregrine-Environment'] = envHeader
  return new Request(`https://${host}/api/bundles/enroll`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ order_id: 'PRGN-20261127-ABC123', email: 'buyer@example.com', course_id: '23c9297a-a4c2-4237-baa7-244646de1662' }),
  })
}

test('enroll refuses cross-environment calls before touching the database', async () => {
  const prev = { ...process.env }
  try {
    process.env.LMS_API_KEY = 'storefront_lms_api_key_value_at_least_32_chars'
    delete process.env.LMS_ENROLLMENT_SECRET
    delete process.env.NEXT_PUBLIC_SUPABASE_URL
    delete process.env.SUPABASE_SERVICE_ROLE_KEY
    process.env.NEXT_PUBLIC_SITE_URL = 'https://learn.peregrineacademy.in'
    assert.equal((await enroll(enrollRequest('learn.peregrineacademy.in', 'staging'))).status, 409, 'staging caller -> production LMS refused')
    assert.notEqual((await enroll(enrollRequest('learn.peregrineacademy.in', 'production'))).status, 409)
    assert.notEqual((await enroll(enrollRequest('learn.peregrineacademy.in', null))).status, 409, 'legacy caller accepted in production')
    process.env.NEXT_PUBLIC_SITE_URL = 'https://lms-staging.example.test'
    assert.equal((await enroll(enrollRequest('lms-staging.example.test', 'production'))).status, 409, 'production caller -> staging LMS refused')
    assert.equal((await enroll(enrollRequest('lms-staging.example.test', null))).status, 409, 'staging requires an explicit staging caller')
    assert.notEqual((await enroll(enrollRequest('lms-staging.example.test', 'staging'))).status, 409)
  } finally {
    process.env = prev
  }
})

test('a Vercel preview is never the production LMS, even with inherited production variables', () => {
  assert.equal(lmsDeploymentEnvironment({ ...PROD_SITE, VERCEL_ENV: 'preview' }, 'learn.peregrineacademy.in'), 'staging')
  assert.equal(lmsDeploymentEnvironment({ ...PROD_SITE, VERCEL_ENV: 'development' }, null), 'staging')
  assert.equal(lmsDeploymentEnvironment({ ...PROD_SITE, VERCEL_ENV: 'production' }, null), 'production')
  assert.equal(resolveStorefrontCheckoutUrl({ ...PROD_SITE, VERCEL_ENV: 'preview' }, null, 'course').ok, false, 'a preview never sends buyers to the production storefront')
})

test('non-production LMS writes only when scoped as staging on a non-production database', () => {
  const prodDb = { NEXT_PUBLIC_SUPABASE_URL: 'https://supabase.peregrinehub.com' }
  const stagingDb = { NEXT_PUBLIC_SUPABASE_URL: 'https://abcdefghijklmnop.supabase.co' }
  assert.equal(checkLmsIsolation({ ...PROD_SITE, ...prodDb }, null).ok, true, 'production unchanged')
  assert.equal(checkLmsIsolation({ ...PROD_SITE, ...prodDb, PEREGRINE_ENVIRONMENT: 'staging' }, null).ok, false, 'mis-scoped staging flag on production')
  assert.equal(checkLmsIsolation({ ...PROD_SITE, ...prodDb, VERCEL_ENV: 'preview' }, null).ok, false, 'preview sharing production config')
  assert.equal(checkLmsIsolation({ ...PROD_SITE, ...prodDb, VERCEL_ENV: 'preview', PEREGRINE_ENVIRONMENT: 'staging' }, null).ok, false, 'preview on the production database')
  assert.equal(checkLmsIsolation({ ...STAGING_SITE, ...stagingDb, PEREGRINE_ENVIRONMENT: 'staging', PEREGRINE_PRODUCTION_DB_HOSTS: 'abcdefghijklmnop.supabase.co' }, null).ok, false, 'owner-listed production host')
  assert.equal(checkLmsIsolation({ ...STAGING_SITE, PEREGRINE_ENVIRONMENT: 'staging' }, null).ok, false, 'no database configured')
  assert.equal(checkLmsIsolation({ ...STAGING_SITE, ...stagingDb, PEREGRINE_ENVIRONMENT: 'staging' }, null).ok, true)
})

test('enroll on a preview that shares the production configuration fails closed before any database call', async () => {
  const prev = { ...process.env }
  try {
    process.env.LMS_API_KEY = 'storefront_lms_api_key_value_at_least_32_chars'
    delete process.env.LMS_ENROLLMENT_SECRET
    delete process.env.SUPABASE_SERVICE_ROLE_KEY
    process.env.NEXT_PUBLIC_SITE_URL = 'https://learn.peregrineacademy.in'
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://supabase.peregrinehub.com'
    process.env.VERCEL_ENV = 'preview'
    delete process.env.PEREGRINE_ENVIRONMENT
    const a = await enroll(enrollRequest('lms-peregrine-git-x.vercel.app', 'staging'))
    assert.equal(a.status, 503)
    assert.equal((await a.json()).code, 'ENV_NOT_ISOLATED')
    process.env.PEREGRINE_ENVIRONMENT = 'staging'
    const b = await enroll(enrollRequest('lms-peregrine-git-x.vercel.app', 'staging'))
    assert.equal((await b.json()).code, 'ENV_NOT_ISOLATED', 'preview on the production database')
  } finally {
    process.env = prev
  }
})
