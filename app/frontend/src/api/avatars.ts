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
export const AVATAR_BATCH_SIZE = 6
const AVATAR_TTL_MS = 5 * 60_000
const MAX_AVATARS = 48

export function fetchAvatar(path = avatarPath()): Promise<Blob> {
  const cached = avatars.get(path)
  if (cached && cached.expires > Date.now()) return cached.request

  const request = loadAvatar(path)
  avatars.delete(path)
  if (avatars.size >= MAX_AVATARS) {
    const oldest = avatars.keys().next().value
    if (oldest !== undefined) avatars.delete(oldest)
  }
  avatars.set(path, { expires: Date.now() + AVATAR_TTL_MS, request })
  request.catch(() => {
    if (avatars.get(path)?.request === request) avatars.delete(path)
  })
  return request
}

type Photo = { base64: string; content_type: string }
type PendingAvatar = {
  id: number
  resolve: (photo: Photo) => void
  reject: (reason: unknown) => void
}
const groups = new Map<string, PendingAvatar[]>()

async function flush(group: string, kind: string, contentID: number) {
  const entries = groups.get(group)!
  groups.delete(group)
  for (let start = 0; start < entries.length; start += AVATAR_BATCH_SIZE) {
    const batch = entries.slice(start, start + AVATAR_BATCH_SIZE)
    const target = { kind, content_id: contentID }
    try {
      if (batch.length === 1) {
        batch[0].resolve(
          await call<Photo>('getAvatar', { ...target, user_id: batch[0].id }),
        )
        continue
      }
      const { photos } = await call<{ photos: Record<string, Photo | null> }>(
        'getAvatar',
        { ...target, user_ids: batch.map((entry) => entry.id) },
      )
      for (const entry of batch) {
        const photo = photos['u' + entry.id] ?? photos[entry.id]
        if (photo) entry.resolve(photo)
        else entry.reject(new Error('Avatar unavailable'))
      }
    } catch (error) {
      for (const entry of batch) entry.reject(error)
    }
  }
}

function participantPhoto(path: string) {
  const [kind, contentID, userID] = path.split(':')
  const group = kind + ':' + contentID
  return new Promise<Photo>((resolve, reject) => {
    let entries = groups.get(group)
    if (!entries) {
      entries = []
      groups.set(group, entries)
      queueMicrotask(() => void flush(group, kind, Number(contentID)))
    }
    entries.push({ id: Number(userID), resolve, reject })
  })
}

async function loadAvatar(path: string): Promise<Blob> {
  const result = await (path === 'self'
    ? call<Photo>('getAvatar')
    : participantPhoto(path))
  const bytes = Uint8Array.from(atob(result.base64), (c) => c.charCodeAt(0))
  return new Blob([bytes], { type: result.content_type })
}
