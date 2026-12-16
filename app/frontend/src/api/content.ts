import { call } from './serverless'
import type {
  BoardContent,
  ContentFilter,
  ContentKind,
  ContentPage,
  Issue,
  IssuePage,
  Suggestion,
  SuggestionComment,
  SuggestionPage,
  SuggestionSort,
  SuggestionTag,
} from './types'

export function localizedCard(
  item: BoardContent,
  language: string,
): BoardContent {
  const translation = item.translations?.[language === 'ru' ? 'ru' : 'en']
  if (!translation) return item
  const title = translation.title
  const why_it_matters = translation.why_it_matters ?? item.why_it_matters
  if (item.kind === 'issue') {
    return {
      ...item,
      title,
      why_it_matters,
      problem: translation.problem ?? item.problem,
    }
  }
  return {
    ...item,
    title,
    why_it_matters,
    what_we_want: translation.what_we_want ?? item.what_we_want,
    how_to_achieve: translation.how_to_achieve ?? item.how_to_achieve,
  }
}

const PAGE_SIZE = 20

let firstPage: { request: Promise<ContentPage>; expires: number } | undefined

export function preloadFeed() {
  const request = listContent('all', 'rating', '', PAGE_SIZE)
  firstPage = { request, expires: Date.now() + 15_000 }
  request.catch(() => {
    if (firstPage?.request === request) firstPage = undefined
  })
}

export function takePreloadedFeed() {
  const page = firstPage
  firstPage = undefined
  return page && page.expires > Date.now() ? page.request : undefined
}

function listSuggestions(
  sort: SuggestionSort,
  query = '',
  limit = 20,
  cursor = '',
  signal?: AbortSignal,
): Promise<SuggestionPage> {
  const params: Record<string, unknown> = {
    sort,
    limit: limit,
  }
  if (query) params.q = query
  if (cursor) params.cursor = cursor
  return call('listContent', { kind: 'suggestion', ...params }, signal)
}

function listIssues(
  sort: SuggestionSort,
  query = '',
  limit = 20,
  cursor = '',
  signal?: AbortSignal,
): Promise<IssuePage> {
  const params: Record<string, unknown> = { sort, limit: limit }
  if (query) params.q = query
  if (cursor) params.cursor = cursor
  return call('listContent', { kind: 'issue', ...params }, signal)
}

export async function listContent(
  kind: ContentFilter,

  sort: SuggestionSort,
  query = '',
  limit = 20,
  cursor = '',
  signal?: AbortSignal,
): Promise<ContentPage> {
  if (kind === 'all' || kind === 'mine') {
    const params: Record<string, unknown> = { sort, limit: limit }
    if (query) params.q = query
    if (cursor) params.cursor = cursor
    return call(
      'listContent',
      { kind: 'all', mine: kind === 'mine', ...params },
      signal,
    )
  }
  if (kind === 'issue') {
    const page = await listIssues(sort, query, limit, cursor, signal)
    return { ...page, items: page.issues }
  }
  const page = await listSuggestions(sort, query, limit, cursor, signal)
  return { ...page, items: page.suggestions }
}

function getSuggestion(
  id: number,
): Promise<{ suggestion: Suggestion; comments: SuggestionComment[] }> {
  return call('getContent', { kind: 'suggestion', id })
}

function getIssue(
  id: number,
): Promise<{ issue: Issue; comments: SuggestionComment[] }> {
  return call('getContent', { kind: 'issue', id })
}

async function getContent(
  kind: ContentKind,

  id: number,
): Promise<{ content: BoardContent; comments: SuggestionComment[] }> {
  if (kind === 'issue') {
    const result = await getIssue(id)
    return { content: result.issue, comments: result.comments }
  }
  const result = await getSuggestion(id)
  return { content: result.suggestion, comments: result.comments }
}

type DetailData = { content: BoardContent; comments: SuggestionComment[] }
type DetailSnapshot = {
  data: DetailData | null
  error: string
  voting?: boolean
  sending?: boolean
  failedComment?: { comment: SuggestionComment; after: number }
}

function createDetail(kind: ContentKind, id: number) {
  let snapshot: DetailSnapshot = { data: null, error: '' }
  let freshUntil = 0
  let pending: Promise<void> | undefined
  const listeners = new Set<() => void>()

  function publish(data: DetailData | null, error = '') {
    snapshot = data ? { ...snapshot, data, error } : { data, error }
    for (const notify of listeners) notify()
  }

  function load() {
    if (
      pending ||
      snapshot.voting ||
      snapshot.sending ||
      snapshot.failedComment ||
      Date.now() < freshUntil
    )
      return pending
    if (snapshot.error) publish(null)
    const request = getContent(kind, id).then(
      (result) => {
        if (pending !== request) return
        pending = undefined
        freshUntil = Date.now() + 15_000
        publish(result)
      },
      (reason: unknown) => {
        if (pending !== request) return
        pending = undefined
        const message = reason instanceof Error ? reason.message : 'error'
        if (
          !snapshot.data ||
          ['not found', 'forbidden', 'unauthorized'].includes(message)
        )
          publish(null, message)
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
      // A read started before the write cannot overwrite its result.
      pending = undefined
      publish(change(snapshot.data))
    },
    clear() {
      pending = undefined
      freshUntil = 0
      publish(null, 'not found')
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
    if (entries.size > 20) {
      const oldest = entries.keys().next().value
      if (oldest !== undefined) entries.delete(oldest)
    }
    return detail
  }
}

export function createSuggestion(input: {
  title: string
  what_we_want: string
  why_it_matters: string
  how_to_achieve: string
  tags: SuggestionTag[]
}): Promise<{ suggestion: Suggestion }> {
  return call('createContent', { kind: 'suggestion', ...input })
}

export function createIssue(input: {
  title: string
  problem: string
  why_it_matters: string
  tags: SuggestionTag[]
}): Promise<{ issue: Issue }> {
  return call('createContent', { kind: 'issue', ...input })
}

export function voteSuggestion(
  id: number,
  value: -1 | 0 | 1,
): Promise<{ suggestion: Suggestion }> {
  return call('voteContent', { kind: 'suggestion', id, value })
}

export function voteIssue(
  id: number,
  value: -1 | 0 | 1,
): Promise<{ issue: Issue }> {
  return call('voteContent', { kind: 'issue', id, value })
}

export function setSuggestionSubscription(
  id: number,
  subscribed: boolean,
): Promise<{ suggestion: Suggestion }> {
  return call('subscribeContent', { kind: 'suggestion', id, subscribed })
}

export function setIssueSubscription(
  id: number,
  subscribed: boolean,
): Promise<{ issue: Issue }> {
  return call('subscribeContent', { kind: 'issue', id, subscribed })
}

export function createSuggestionComment(
  id: number,
  body: string,
  replyToCommentID?: number,
  retryAfterID?: number,
): Promise<{ comment: SuggestionComment }> {
  return call('createComment', {
    kind: 'suggestion',
    id,
    body,
    reply_to_comment_id: replyToCommentID,
    ...(retryAfterID === undefined ? {} : { retry_after_id: retryAfterID }),
  })
}

export function createIssueComment(
  id: number,
  body: string,
  replyToCommentID?: number,
  retryAfterID?: number,
): Promise<{ comment: SuggestionComment }> {
  return call('createComment', {
    kind: 'issue',
    id,
    body,
    reply_to_comment_id: replyToCommentID,
    ...(retryAfterID === undefined ? {} : { retry_after_id: retryAfterID }),
  })
}

export function deleteComment(
  id: number,
): Promise<{ ok: true; suggestion_id: number }> {
  return call('deleteComment', { id })
}

const feedLifetime = 30_000
const diskLifetime = 5 * 60_000
let database: Promise<IDBDatabase> | undefined

function openCache() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('mtonga-feed', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('pages')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
  return database
}

async function storedPage(
  key: string,
  page?: ContentPage | null,
): Promise<ContentPage | undefined> {
  try {
    const db = await openCache()
    const store = db
      .transaction('pages', page === undefined ? 'readonly' : 'readwrite')
      .objectStore('pages')
    if (page === null) store.delete(key)
    else if (page) store.put({ page, expires: Date.now() + diskLifetime }, key)
    else
      return await new Promise<ContentPage | undefined>((resolve) => {
        const request = store.get(key)
        request.onerror = () => resolve(undefined)
        request.onsuccess = () => {
          const record = request.result
          resolve(record?.expires > Date.now() ? record.page : undefined)
        }
      })
  } catch {
    // Storage is optional in private or restricted WebViews.
  }
}

type FeedState = {
  page?: ContentPage
  restored?: boolean
  error: string
  loadingMore: boolean
  loadMoreError: string
}

function createFeed(
  kind: ContentFilter,
  sort: SuggestionSort,
  search: string,
  key: string | null,
) {
  let state: FeedState = { error: '', loadingMore: false, loadMoreError: '' }
  let freshUntil = 0
  let generation = 0
  let reading = false
  const listeners = new Set<() => void>()
  function publish(change: Partial<FeedState>) {
    state = { ...state, ...change }
    for (const notify of listeners) notify()
  }
  const feed = {
    scroll: 0,
    getSnapshot: () => state,
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => {
        listeners.delete(notify)
      }
    },
    async load(more = false) {
      if (
        reading ||
        (more ? !state.page?.next_cursor : freshUntil > Date.now())
      )
        return
      const version = ++generation
      reading = true
      publish({ error: '', loadingMore: more, loadMoreError: '' })
      if (!state.page && key && version === 1) {
        void storedPage(key).then((page) => {
          if (page && version === generation && !state.page && reading)
            publish({ page, restored: true })
        })
      }
      try {
        const initial =
          !more &&
          kind === 'all' &&
          sort === 'rating' &&
          !search &&
          version === 1
        const cursor = more ? state.page?.next_cursor : ''
        const result = await ((initial && takePreloadedFeed()) ||
          listContent(kind, sort, search, PAGE_SIZE, cursor))
        if (version !== generation) return
        let page = result
        if (more && state.page) {
          const items = state.page.items
          const known = new Set(items.map((item) => item.id))
          page = {
            ...result,
            items: [
              ...items,
              ...result.items.filter((item) => !known.has(item.id)),
            ],
          }
        } else {
          if (key) void storedPage(key, result)
          if (
            state.page &&
            state.page.items.length > PAGE_SIZE &&
            result.next_cursor
          ) {
            const previous = state.page
            const known = new Set(result.items.map((item) => item.id))
            const tail = previous.items
              .slice(PAGE_SIZE)
              .filter((item) => !known.has(item.id))
            page = {
              ...result,
              items: [...result.items, ...tail],
              next_cursor: previous.next_cursor,
            }
          }
        }
        freshUntil = Date.now() + feedLifetime
        publish({ page, restored: false, loadingMore: false })
      } catch (reason) {
        if (version !== generation) return
        const message = reason instanceof Error ? reason.message : 'error'
        if (more) publish({ loadingMore: false, loadMoreError: message })
        else if (!state.page) publish({ error: message })
      } finally {
        if (version === generation) reading = false
      }
    },
    update(id: number, change: (item: BoardContent) => BoardContent) {
      const page = state.page
      if (!page?.items.some((item) => item.id === id)) return
      if (reading && !state.loadingMore) {
        generation++
        reading = false
      }
      const items = page.items.map((item) =>
        item.id === id ? change(item) : item,
      )
      publish({ page: { ...page, items } })
      if (key) void storedPage(key, null)
    },
    invalidate() {
      generation++
      reading = false
      freshUntil = 0
      feed.scroll = 0
      publish({
        page: undefined,
        error: '',
        loadingMore: false,
        loadMoreError: '',
      })
    },
  }
  return feed
}

export function createFeedCache(viewer: number) {
  const entries = new Map<string, ReturnType<typeof createFeed>>()
  const prefix = 'v2:' + viewer + ':'
  return {
    get(kind: ContentFilter, sort: SuggestionSort, search: string) {
      const key = prefix + kind + ':' + sort + ':' + search
      const feed =
        entries.get(key) ?? createFeed(kind, sort, search, search ? null : key)
      entries.delete(key)
      entries.set(key, feed)
      if (entries.size > 16) {
        const oldestSearch = Array.from(entries.keys()).find(
          (k) => k.split(':').length > 5 || !k.endsWith(':'),
        )
        if (oldestSearch && oldestSearch !== key) entries.delete(oldestSearch)
      }
      return feed
    },
    update(id: number, change: (item: BoardContent) => BoardContent) {
      for (const feed of entries.values()) feed.update(id, change)
    },
    invalidate() {
      for (const feed of entries.values()) feed.invalidate()
      for (const kind of ['all', 'mine', 'issue', 'suggestion'])
        for (const sort of ['rating', 'newest'])
          void storedPage(prefix + kind + ':' + sort + ':', null)
    },
  }
}
