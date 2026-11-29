import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('LMS bundle describes Reader AI as a limited non-paid preview', () => {
  const page = readFileSync(new URL('../src/app/bundles/[slug]/page.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(page, /AI tutor is a separate subscription/i)
  assert.match(page, /optional limited AI conversation preview/i)
  assert.match(page, /not a paid part of this bundle/i)
})
