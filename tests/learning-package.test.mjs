import test from 'node:test'
import assert from 'node:assert/strict'
import { formatAccessEnd, learningPackageEnabled, READER_BUY_URL, READER_URL, ROADMAP } from '../src/lib/learning-package.ts'

test('hidden unless switched on', () => {
  assert.equal(learningPackageEnabled({}), false)
  assert.equal(learningPackageEnabled({ NEXT_PUBLIC_LEARNING_PACKAGE_ENABLED: '1' }), false)
  assert.equal(learningPackageEnabled({ NEXT_PUBLIC_LEARNING_PACKAGE_ENABLED: 'true' }), true)
})
test('eight weeks, only verified story matches, links carry no token', () => {
  assert.deepEqual(ROADMAP.map((w) => w.module), [1, 2, 3, 4, 5, 6, 7, 8])
  assert.deepEqual(ROADMAP.map((w) => w.story?.lesson ?? null), [1, 6, 4, null, 5, null, null, 7])
  for (const url of [READER_URL, READER_BUY_URL]) assert.doesNotMatch(url, /token|email|claim/)
})
test('access end is shown in Indian time; no date means no claim', () => {
  assert.equal(formatAccessEnd('2027-12-31T20:00:00Z'), '1 January 2028')
  assert.equal(formatAccessEnd(null), null)
  assert.equal(formatAccessEnd('bad'), null)
})
