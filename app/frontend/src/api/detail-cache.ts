import { getContent } from './content'
import {
  contentErrorCode,
  isAccessError,
  ServerlessRequestError,
} from './serverless'
import type { BoardContent, ContentKind, SuggestionComment } from './types'

const DETAIL_TTL_MS = 15_000
const MAX_DETAILS = 20

type DetailData = { content: BoardContent; comments: SuggestionComment[] }
type DetailSnapshot = {
  data: DetailData | null
  error: Error | null
  voting?: boolean
  sending?: boolean
  failedComment?: { comment: SuggestionComment; after: number }
}

function createDetail(kind: ContentKind, id: number) {
  let snapshot: DetailSnapshot = { data: null, error: null }
  let freshUntil = 0
  let pending: Promise<void> | undefined
  const listeners = new Set<() => void>()

  function publish(data: DetailData | null, error: Error | null = null) {
    snapshot = data ? { ...snapshot, data, error } : { data, error }
    for (const notify of listeners) notify()
  }

  function load() {
    if (
      pending ||
      snapshot.voting ||
      snapshot.sending ||
      Date.now() < freshUntil
    )
      return pending
    if (snapshot.error) publish(null)
    const request = getContent(kind, id).then(
      (result) => {
        if (pending !== request) return
        pending = undefined
        freshUntil = Date.now() + DETAIL_TTL_MS
        const failed = snapshot.failedComment
        if (
          failed &&
          result.comments.some(
            (item) =>
              item.id > failed.after &&
              item.author_id === failed.comment.author_id &&
              item.body === failed.comment.body &&
              item.reply_to?.id === failed.comment.reply_to?.id,
          )
        )
          snapshot = { ...snapshot, failedComment: undefined }
        publish(result)
      },
      (reason: unknown) => {
        if (pending !== request) return
        pending = undefined
        if (
          !snapshot.data ||
          contentErrorCode(reason) === 'NOT_FOUND' ||
          isAccessError(reason)
        )
          publish(null, reason instanceof Error ? reason : new Error('error'))
      },
    )
    pending = request
    return request
  }

  return {
    kind,
    id,
    load,
    refreshTranslation() {
      if (snapshot.data && !snapshot.data.content.translations) {
        freshUntil = 0
        return load()
      }
    },
    getSnapshot: () => snapshot,
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => {
        listeners.delete(notify)
      }
    },
    update(
      change: (current: DetailData) => DetailData,
      flags: Partial<
        Pick<DetailSnapshot, 'sending' | 'voting' | 'failedComment'>
      > = {},
    ) {
      snapshot = { ...snapshot, ...flags }
      if (!snapshot.data) return
      pending = undefined
      if (flags.failedComment) freshUntil = 0
      publish(change(snapshot.data))
    },
    clear() {
      pending = undefined
      freshUntil = 0
      publish(
        null,
        new ServerlessRequestError({ type: 'NOT_FOUND', message: 'not found' }),
      )
    },
  }
}

export type ContentDetail = ReturnType<typeof createDetail>

export function createDetailCache() {
  const entries = new Map<string, ContentDetail>()
  return (kind: ContentKind, id: number) => {
    const key = kind + ':' + id
    const detail = entries.get(key) ?? createDetail(kind, id)
    entries.delete(key)
    entries.set(key, detail)
    if (entries.size > MAX_DETAILS) {
      const oldest = entries.keys().next().value
      if (oldest !== undefined) entries.delete(oldest)
    }
    return detail
  }
}
