import { useCallback, useRef, useState } from 'react'

export const EXPERIMENTAL_FEATURE_TAP_COUNT = 7

export function experimentalFeaturesKey(userId: number): string {
  return `tonofdevs:experimental:profile-unlocked:${userId}`
}

export function welcomeReplayKey(userId: number): string {
  return `tonofdevs:experimental:replay-welcome:${userId}`
}

export function adminModeKey(userId: number): string {
  return `tonofdevs:admin:mode:${userId}`
}

export function shouldUnlockExperimentalFeatures(taps: number): boolean {
  return taps >= EXPERIMENTAL_FEATURE_TAP_COUNT
}

export function initialAdminMode(userId: number, isAdmin: boolean): boolean {
  if (!isAdmin) return false
  try {
    return localStorage.getItem(adminModeKey(userId)) !== '0'
  } catch {
    return true
  }
}

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

function writeFlag(key: string, enabled: boolean): void {
  try {
    localStorage.setItem(key, enabled ? '1' : '0')
  } catch {}
}

export function readWelcomeReplay(userId: number): boolean {
  return readFlag(welcomeReplayKey(userId))
}

export function useExperimentalFeatures(userId: number, isAdmin: boolean) {
  const [unlocked, setUnlocked] = useState(() =>
    readFlag(experimentalFeaturesKey(userId)),
  )
  const [welcomeReplayEnabled, setWelcomeReplayEnabledState] = useState(() =>
    readWelcomeReplay(userId),
  )
  const [adminModeEnabled, setAdminModeEnabledState] = useState(() =>
    initialAdminMode(userId, isAdmin),
  )
  const consecutiveProfileTaps = useRef(0)

  const registerProfileTap = useCallback(() => {
    if (unlocked) return
    consecutiveProfileTaps.current += 1
    if (shouldUnlockExperimentalFeatures(consecutiveProfileTaps.current)) {
      consecutiveProfileTaps.current = 0
      setUnlocked(true)
      writeFlag(experimentalFeaturesKey(userId), true)
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('success')
    }
  }, [unlocked, userId])

  const resetProfileTaps = useCallback(() => {
    consecutiveProfileTaps.current = 0
  }, [])

  const setWelcomeReplayEnabled = useCallback(
    (enabled: boolean) => {
      setWelcomeReplayEnabledState(enabled)
      writeFlag(welcomeReplayKey(userId), enabled)
    },
    [userId],
  )

  const setAdminModeEnabled = useCallback(
    (enabled: boolean) => {
      if (!isAdmin) return
      setAdminModeEnabledState(enabled)
      writeFlag(adminModeKey(userId), enabled)
    },
    [isAdmin, userId],
  )

  return {
    unlocked,
    welcomeReplayEnabled,
    setWelcomeReplayEnabled,
    adminModeEnabled: isAdmin && adminModeEnabled,
    setAdminModeEnabled,
    registerProfileTap,
    resetProfileTaps,
  }
}
