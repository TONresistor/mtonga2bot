import { call } from './serverless'
import type { ContentKind } from './types'

// Opaque lookup keys retained for the existing avatar cache's callers.
export function avatarPath(): string {
  return 'self'
}
export function contentAuthorAvatarPath(
  kind: ContentKind,
  contentID: number,
  userID: number,
): string {
  return `${kind}:${contentID}:${userID}`
}
const avatars = new Map<string, { expires: number; request: Promise<Blob> }>()
const cacheLifetime = 5 * 60_000
const maxAvatars = 48

export function fetchAvatar(path = avatarPath()): Promise<Blob> {
  const cached = avatars.get(path)
  if (cached && cached.expires > Date.now()) return cached.request

  const request = loadAvatar(path)
  avatars.delete(path)
  if (avatars.size >= maxAvatars) {
    const oldest = avatars.keys().next().value
    if (oldest !== undefined) avatars.delete(oldest)
  }
  avatars.set(path, { expires: Date.now() + cacheLifetime, request })
  request.catch(() => {
    if (avatars.get(path)?.request === request) avatars.delete(path)
  })
  return request
}

async function loadAvatar(path: string): Promise<Blob> {
  const [kind, contentID, userID] = path.split(':')
  const input =
    path === 'self'
      ? {}
      : { kind, content_id: Number(contentID), user_id: Number(userID) }
  const result = await call<{ base64: string; content_type: string }>(
    'getAvatar',
    input,
  )
  const bytes = Uint8Array.from(atob(result.base64), (c) => c.charCodeAt(0))
  return new Blob([bytes], { type: result.content_type })
}
