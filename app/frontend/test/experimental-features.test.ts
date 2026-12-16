import assert from 'node:assert/strict'
import test from 'node:test'
import {
  adminModeKey,
  EXPERIMENTAL_FEATURE_TAP_COUNT,
  experimentalFeaturesKey,
  initialAdminMode,
  shouldUnlockExperimentalFeatures,
  welcomeReplayKey,
} from '../src/app/experimental-features.js'

test('experimental features unlock after seven consecutive profile taps', () => {
  assert.equal(EXPERIMENTAL_FEATURE_TAP_COUNT, 7)
  assert.equal(shouldUnlockExperimentalFeatures(6), false)
  assert.equal(shouldUnlockExperimentalFeatures(7), true)
  assert.equal(
    experimentalFeaturesKey(42),
    'tonofdevs:experimental:profile-unlocked:42',
  )
  assert.equal(welcomeReplayKey(42), 'tonofdevs:experimental:replay-welcome:42')
})

test('verified admins start enabled unless they opted out on this device', (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  })
  const values = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key: string) => values.get(key) ?? null },
  })
  assert.equal(initialAdminMode(42, true), true)
  values.set(adminModeKey(42), '0')
  assert.equal(initialAdminMode(42, true), false)
  assert.equal(initialAdminMode(43, true), true)
  values.set(adminModeKey(42), '1')
  assert.equal(initialAdminMode(42, false), false)
  assert.equal(initialAdminMode(42, true), true)
})
