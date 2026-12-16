import { listContent, PAGE_SIZE } from './content'
import { errorMessage, isAccessError } from './serverless'
import type {
  BoardContent,
  ContentFilter,
  ContentPage,
  SuggestionSort,
} from './types'

const PRELOAD_TTL_MS = 15_000
const MAX_FEEDS = 16
let firstPage: { request: Promise<ContentPage>; expires: number } | undefined

export function preloadFeed() {
  const request = listContent('all', 'rating', '', PAGE_SIZE)
  firstPage = { request, expires: Date.now() + PRELOAD_TTL_MS }
  request.catch(() => {
    if (firstPage?.request === request) firstPage = undefined
  })
}

export function takePreloadedFeed() {
  const page = firstPage
  firstPage = undefined
  return page && page.expires > Date.now() ? page.request : undefined
}

const FEED_TTL_MS = 30_000
const DISK_TTL_MS = 5 * 60_000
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
    else if (page) store.put({ page, expires: Date.now() + DISK_TTL_MS }, key)
    else
      return await new Promise<ContentPage | undefined>((resolve) => {
        const request = store.get(key)
        request.onerror = () => resolve(undefined)
        request.onsuccess = () => {
          const record = request.result
          resolve(record?.expires > Date.now() ? record.page : undefined)
        }
      })
  } catch {}
}

type FeedState = {
  page?: ContentPage
  restored?: boolean
  error: string
  loadingMore: boolean
  loadMoreError: string
}

function appendPage(current: ContentPage, next: ContentPage): ContentPage {
  const known = new Set(current.items.map((item) => item.id))
  return {
    ...next,
    items: [
      ...current.items,
      ...next.items.filter((item) => !known.has(item.id)),
    ],
  }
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
    isSearch: !!search,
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
          page = appendPage(state.page, result)
        } else {
          const previousCount = state.page?.items.length ?? 0
          const seenCursors = new Set<string>()
          while (page.items.length < previousCount && page.next_cursor) {
            const next = page.next_cursor
            if (seenCursors.has(next)) break
            seenCursors.add(next)
            const tail = await listContent(kind, sort, search, PAGE_SIZE, next)
            if (version !== generation) return
            page = appendPage(page, tail)
          }
          if (key) void storedPage(key, result)
        }
        freshUntil = Date.now() + FEED_TTL_MS
        publish({ page, restored: false, loadingMore: false })
      } catch (reason) {
        if (version !== generation) return
        const message = errorMessage(reason)
        if (isAccessError(reason)) {
          if (key) void storedPage(key, null)
          freshUntil = 0
          publish({ page: undefined, error: message, loadingMore: false })
        } else if (more) publish({ loadingMore: false, loadMoreError: message })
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
      if (entries.size > MAX_FEEDS) {
        for (const [candidate, entry] of entries) {
          if (entry.isSearch) {
            entries.delete(candidate)
            break
          }
        }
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
