import test from 'node:test'
import assert from 'node:assert/strict'
import { publicOrigin, safeNextPath } from '../src/lib/auth-redirect.ts'

const proxied = (headers) => new Request('https://localhost:3000/api/auth/callback', { headers })

test('behind a proxy the redirect uses the public host, never localhost', () => {
  assert.equal(publicOrigin(proxied({ host: 'learn.peregrineacademy.in' }), false), 'https://learn.peregrineacademy.in')
  assert.equal(publicOrigin(proxied({ 'x-forwarded-host': 'learn.peregrineacademy.in', host: 'localhost:3000' }), false), 'https://learn.peregrineacademy.in')
})

test('next is limited to same-site paths', () => {
  assert.equal(safeNextPath('/courses/1?tab=2'), '/courses/1?tab=2')
  for (const bad of [null, '', '@evil.example', '.evil.example', '//evil.example', '/\\evil.example', 'https://evil.example', '/\t/evil.example']) {
    assert.equal(safeNextPath(bad), '/dashboard', String(bad))
  }
})
