const FALLBACK_PREFIX = '_tg_cs_fallback:'
const CLOUD_TIMEOUT_MS = 3_000

export const ONBOARDED_KEY = 'onboarded_mtonga_v1'
export const LANG_KEY = 'lang'

function readFallback(key: string): string | null {
  try {
    return localStorage.getItem(FALLBACK_PREFIX + key)
  } catch {
    return null
  }
}

function writeFallback(key: string, value: string): boolean {
  try {
    localStorage.setItem(FALLBACK_PREFIX + key, value)
    return true
  } catch {
    return false
  }
}

export function cachedPreference(key: string, userID: number) {
  return readFallback(key + ':' + userID)
}

export function rememberPreference(
  key: string,
  userID: number,
  value: string | null,
) {
  writeFallback(key + ':' + userID, value ?? '')
}

export async function getCloudItem(key: string): Promise<string | null> {
  // The welcome fallback is read by App only after the account is verified.
  const fallback = () => (key === ONBOARDED_KEY ? null : readFallback(key))
  const previous = fallback()
  const cs = window.Telegram?.WebApp?.CloudStorage
  if (!cs) return previous
  return new Promise((resolve) => {
    let settled = false
    const finish = (value: string | null) => {
      if (settled) return
      settled = true
      window.clearTimeout(timeout)
      resolve(value)
    }
    const timeout = window.setTimeout(
      () => finish(fallback()),
      CLOUD_TIMEOUT_MS,
    )
    try {
      cs.getItem(key, (err, value) => {
        if (settled) return
        if (err || fallback() !== previous) finish(fallback())
        else {
          if (key !== ONBOARDED_KEY) writeFallback(key, value ?? '')
          finish(value || null)
        }
      })
    } catch {
      finish(fallback())
    }
  })
}

export async function setCloudItem(
  key: string,
  value: string,
): Promise<boolean> {
  const cached = key !== ONBOARDED_KEY && writeFallback(key, value)
  const cs = window.Telegram?.WebApp?.CloudStorage
  if (!cs) return cached
  return new Promise((resolve) => {
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      window.clearTimeout(timeout)
      resolve(ok)
    }
    const timeout = window.setTimeout(() => finish(false), CLOUD_TIMEOUT_MS)
    try {
      cs.setItem(key, value, (err, ok) => finish(!err && !!ok))
    } catch {
      finish(false)
    }
  })
}
