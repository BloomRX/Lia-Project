import assert from 'node:assert/strict'
import { test } from 'node:test'

import { containsPresencePoint, presenceActionBounds } from '../src/shared/presence-action.ts'

test('the Presence action has a bounded hit area on a monitor left of the primary', () => {
  const bounds = presenceActionBounds({ x: -240, y: 72, width: 240, height: 360 })
  assert.deepEqual(bounds, { x: -212, y: 386, width: 184, height: 38 })
  assert.equal(containsPresencePoint(bounds, { x: -120, y: 402 }), true)
  assert.equal(containsPresencePoint(bounds, { x: -120, y: 340 }), false)
  assert.equal(containsPresencePoint(bounds, { x: -213, y: 402 }), false)
  assert.equal(containsPresencePoint(bounds, { x: -212, y: 386 }), true)
  assert.equal(containsPresencePoint(bounds, { x: -28, y: 386 }), false)
  assert.equal(containsPresencePoint(bounds, { x: -120, y: 424 }), false)
})

test('the hit area follows the width of a scaled overlay', () => {
  const bounds = { x: 0, y: 0, width: 120, height: 180 }
  assert.deepEqual(presenceActionBounds(bounds), { x: 8, y: 134, width: 104, height: 38 })
  assert.equal(presenceActionBounds({ ...bounds, height: 36 }), undefined)
})
