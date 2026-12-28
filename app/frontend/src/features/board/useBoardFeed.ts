import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  AVATAR_BATCH_SIZE,
  createFeedCache,
  contentAuthorAvatarPath,
  fetchAvatar,
  type ContentFilter,
  type SuggestionSort,
  type WebAppUser,
  type ContentDetail,
  type ContentKind,
} from '../../api/index'
import { captureOrder, foldResults } from './board-motion'

const PREFETCH_DELAY_MS = 450
const PREFETCH_CARDS = 2
const PREFETCH_MAX_COMMENTS = 20
const SEARCH_DELAY_MS = 250

export function useBoardFeed(
  user: WebAppUser,
  initialKind: ContentFilter,
  active: boolean,
  covered: boolean,
  getDetail: (kind: ContentKind, id: number) => ContentDetail,
) {
  const [kind, setKind] = useState<ContentFilter>(initialKind)
  const [feeds] = useState(() => createFeedCache(user.id))
  const [sorts, setSorts] = useState<
    Partial<Record<ContentFilter, SuggestionSort>>
  >({})
  const sort = sorts[kind] ?? 'rating'
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const feed = useMemo(
    () => feeds.get(kind, sort, search),
    [feeds, kind, sort, search],
  )
  const state = useSyncExternalStore(feed.subscribe, feed.getSnapshot)
  const { page, restored, error, loadingMore, loadMoreError } = state
  const loading = !page && !error
  const nextCursor = page?.next_cursor ?? null
  const loadSentinel = useRef<HTMLDivElement>(null)
  const boardRef = useRef<HTMLDivElement>(null)
  const waitingFor = useRef<typeof feed | null>(null)
  const reorder = useRef<ReturnType<typeof captureOrder>>(undefined)
  const skeleton = useRef({ at: 0, height: 0 })
  const [launchFeed] = useState(feed)

  useLayoutEffect(() => {
    const board = boardRef.current
    if (!board) return
    const enter = active && !!page && !restored && waitingFor.current === feed
    if (loading && search)
      skeleton.current = {
        at: performance.now(),
        height:
          board.querySelector('.feed-skeleton')?.getBoundingClientRect()
            .height ?? 0,
      }
    const folded =
      enter &&
      search &&
      performance.now() - skeleton.current.at >= 150 &&
      foldResults(board, skeleton.current.height)
    board.toggleAttribute('data-enter', enter && !folded)
    waitingFor.current = active && loading ? feed : null
  }, [active, feed, loading, page, restored, search])

  const refresh = () => {
    feeds.invalidate()
    void feed.load()
  }
  useLayoutEffect(() => {
    const screen = boardRef.current?.closest<HTMLElement>('.screen')
    if (!screen) return
    screen.scrollTop = feed.scroll
    const save = () => {
      feed.scroll = screen.scrollTop
    }
    screen.addEventListener('scroll', save, { passive: true })
    return () => screen.removeEventListener('scroll', save)
  }, [feed, active])
  useLayoutEffect(() => {
    reorder.current?.()
    reorder.current = undefined
  }, [feed])
  useEffect(() => {
    if (!active || covered) return
    const sync = () => {
      if (!document.hidden) void feed.load()
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => document.removeEventListener('visibilitychange', sync)
  }, [feed, active, covered])
  useEffect(() => {
    if (!active || covered || !page || search || document.hidden) return
    const connection = (
      navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string }
      }
    ).connection
    if (connection?.saveData || connection?.effectiveType?.includes('2g'))
      return
    let cancelled = false
    const timer = window.setTimeout(() => {
      if (document.hidden) return
      for (const item of page.items.slice(0, PREFETCH_CARDS)) {
        if (item.comment_count > PREFETCH_MAX_COMMENTS) continue
        const detail = getDetail(item.kind, item.id)
        void Promise.resolve(detail.load()).then(() => {
          if (cancelled || document.hidden || item !== page.items[0]) return
          const comments = detail.getSnapshot().data?.comments ?? []
          for (const comment of comments.slice(0, AVATAR_BATCH_SIZE)) {
            if (comment.author_id === user.id && user.photo_url) continue
            void fetchAvatar(
              contentAuthorAvatarPath(item.kind, item.id, comment.author_id),
            ).catch(() => {})
          }
        })
      }
    }, PREFETCH_DELAY_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [active, covered, page, search, getDetail, user.id, user.photo_url])
  useEffect(() => {
    if (!page || performance.getEntriesByName('mtonga:feed-visible').length)
      return
    performance.measure('mtonga:feed-visible')
  }, [page])

  useEffect(() => {
    const timeout = window.setTimeout(
      () => setSearch(query.trim()),
      SEARCH_DELAY_MS,
    )
    return () => window.clearTimeout(timeout)
  }, [query])

  const loadMore = useCallback(() => feed.load(true), [feed])

  useEffect(() => {
    const sentinel = loadSentinel.current
    if (
      !active ||
      covered ||
      !sentinel ||
      !nextCursor ||
      loadMoreError ||
      loadingMore
    )
      return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore()
      },
      { rootMargin: '300px 0px' },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [active, covered, loadMore, loadMoreError, loadingMore, nextCursor])

  const selectSort = (next: SuggestionSort) => {
    if (next === sort) return
    window.Telegram?.WebApp?.HapticFeedback?.selectionChanged()
    reorder.current = captureOrder(boardRef.current)
    setSorts((current) => ({ ...current, [kind]: next }))
  }

  const selectKind = (next: ContentFilter) => {
    if (next === kind) return
    window.Telegram?.WebApp?.HapticFeedback?.selectionChanged()
    setKind(next)
  }

  const delaySkeleton = feed !== launchFeed
  const viewKey = JSON.stringify([kind, sort, search])
  const resetSearch = () => {
    setQuery('')
    setSearch('')
  }
  return {
    state,
    loading,
    boardRef,
    loadSentinel,
    delaySkeleton,
    viewKey,
    filters: {
      kind,
      sort,
      query,
      search,
      setQuery,
      submitSearch: () => setSearch(query.trim()),
      resetSearch,
      selectKind,
      selectSort,
    },
    loadMore,
    retry: () => feed.load(),
    refresh,
    updateCard: feeds.update,
  }
}
