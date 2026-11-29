import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { storefrontCourseUrl } from '../src/lib/storefront-course-sale.ts'

const id = '23c9297a-a4c2-4237-baa7-244646de1662'
const env = { VERCEL_ENV: 'production', NODE_ENV: 'production' }

test('the storefront course links to the storefront with the course preselected', () => {
  const url = new URL(storefrontCourseUrl(env, 'learn.peregrineacademy.in', id))
  assert.match(url.hostname, /(^|\.)peregrineacademy\.in$/)
  assert.equal(url.searchParams.get('product'), 'course')
})
test('other courses and an explicit direct-checkout switch keep LMS behaviour', () => {
  assert.equal(storefrontCourseUrl(env, 'learn.peregrineacademy.in', 'another'), null)
  assert.equal(storefrontCourseUrl({ ...env, LMS_DIRECT_CHECKOUT_ENABLED: 'true' }, 'learn.peregrineacademy.in', id), null)
})
test('login and signup link to the official legal pages and the external AI entry is off by default', () => {
  for (const f of ['../src/components/login-form.tsx', '../src/app/signup/page.tsx']) {
    const s = readFileSync(new URL(f, import.meta.url), 'utf8')
    assert.doesNotMatch(s, /href="#">/)
    assert.match(s, /peregrineacademy\.in\/terms-and-conditions/)
    assert.match(s, /peregrineacademy\.in\/privacy-policy/)
  }
  assert.match(readFileSync(new URL('../src/lib/peregrine-ai.ts', import.meta.url), 'utf8'), /NEXT_PUBLIC_PEREGRINE_AI_ENABLED === 'true'/)
})
