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
  createDetailCache,
  fetchAvatar,
  contentAuthorAvatarPath,
  createFeedCache,
  type BoardContent,
  type ContentFilter,
  type ContentKind,
  type SuggestionSort,
  type WebAppUser,
} from '../../api/index'
import { MTongaFlag } from '../../components/MTongaFlag'
import { useT } from '../../i18n/index'
import { FeedTabs } from './FeedTabs'
import { SuggestionDetail } from './SuggestionDetail'
import { SuggestionCard } from './SuggestionCard'
import { SuggestionWizard } from './SuggestionWizard'
import { contributionPromptMode } from './contribution-prompt'
import './mtonga.css'
import type { ContentTarget } from './suggestion-links'

export function MTonga({
  active,

  user,
  miniAppURL,
  adminModeEnabled,
  initialContent,
  onInitialContentOpened,
}: {
  active: boolean

  user: WebAppUser
  miniAppURL: string
  adminModeEnabled: boolean
  initialContent: ContentTarget | null
  onInitialContentOpened: () => void
}) {
  const { t } = useT()
  const [kind, setKind] = useState<ContentFilter>(initialContent?.kind ?? 'all')
  const mixedFeed = kind === 'all' || kind === 'mine'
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
  const { page, restored, error, loadingMore, loadMoreError } =
    useSyncExternalStore(feed.subscribe, feed.getSnapshot)
  const loading = !page && !error
  const suggestions = page?.items ?? []
  const totals = page?.totals ?? { suggestions: 0, issues: 0 }
  const nextCursor = page?.next_cursor ?? null
  const [creating, setCreating] = useState<ContentKind | 'choose' | null>(null)
  const [getDetail] = useState(createDetailCache)
  const [selected, setSelected] = useState(() =>
    initialContent ? getDetail(initialContent.kind, initialContent.id) : null,
  )

  const openCard = useCallback(
    (item: BoardContent) => {
      const detail = getDetail(item.kind, item.id)
      setSelected(detail)
    },
    [getDetail],
  )
  const loadSentinel = useRef<HTMLDivElement>(null)
  const boardRef = useRef<HTMLDivElement>(null)
  const waitingFor = useRef<typeof feed | null>(null)
  const [launchFeed] = useState(feed)

  useLayoutEffect(() => {
    const board = boardRef.current
    if (!board) return
    // Only stagger the first result of a pending request, never a restored tab.
    const enter = active && !!page && !restored && waitingFor.current === feed
    board.toggleAttribute('data-enter', enter)
    waitingFor.current = active && loading ? feed : null
  }, [active, feed, loading, page, restored])

  useEffect(() => {
    if (initialContent !== null) onInitialContentOpened()
  }, [initialContent, onInitialContentOpened])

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
  useEffect(() => {
    if (!active || selected || creating) return
    const sync = () => {
      if (!document.hidden) void feed.load()
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => document.removeEventListener('visibilitychange', sync)
  }, [feed, active, selected, creating])
  useEffect(() => {
    if (!active || selected || creating || !page || search || document.hidden)
      return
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
      for (const item of page.items.slice(0, 2)) {
        if (item.comment_count > 20) continue
        const detail = getDetail(item.kind, item.id)
        void Promise.resolve(detail.load()).then(() => {
          if (cancelled || document.hidden || item !== page.items[0]) return
          const comments = detail.getSnapshot().data?.comments ?? []
          for (const comment of comments.slice(0, 6)) {
            if (comment.author_id === user.id && user.photo_url) continue
            void fetchAvatar(
              contentAuthorAvatarPath(item.kind, item.id, comment.author_id),
            ).catch(() => {})
          }
        })
      }
    }, 450)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [
    active,
    selected,
    creating,
    page,
    search,
    getDetail,
    user.id,
    user.photo_url,
  ])
  useEffect(() => {
    if (!page || performance.getEntriesByName('mtonga:feed-visible').length)
      return
    performance.measure('mtonga:feed-visible')
  }, [page])

  useEffect(() => {
    const timeout = window.setTimeout(() => setSearch(query.trim()), 250)
    return () => window.clearTimeout(timeout)
  }, [query])

  const loadMore = useCallback(() => feed.load(true), [feed])

  useEffect(() => {
    const sentinel = loadSentinel.current
    if (
      !active ||
      selected ||
      creating ||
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
  }, [
    active,
    selected,
    creating,
    loadMore,
    loadMoreError,
    loadingMore,
    nextCursor,
  ])

  const selectSort = (next: SuggestionSort) => {
    if (next === sort) return
    window.Telegram?.WebApp?.HapticFeedback?.selectionChanged()
    setSorts((current) => ({ ...current, [kind]: next }))
  }

  const selectKind = (next: ContentFilter) => {
    if (next === kind) return
    window.Telegram?.WebApp?.HapticFeedback?.selectionChanged()
    setKind(next)
  }

  const openSuggestionForm = (targetKind: ContentKind | 'choose') => {
    window.Telegram?.WebApp?.HapticFeedback?.impactOccurred('light')
    setCreating(targetKind)
  }

  const checkExistingContributions = () => {
    setCreating(null)
    setQuery('')
    setSearch('')
    selectKind('all')
    window.requestAnimationFrame(() => {
      boardRef.current?.closest<HTMLElement>('.screen')?.scrollTo({ top: 0 })
    })
  }

  const initialLoad = loading
  const delaySkeleton = feed !== launchFeed
  const viewKey = JSON.stringify([kind, sort, search])
  const promptMode = contributionPromptMode({
    query,
    search,
    loading,
    nextCursor,
  })
  const creationActions =
    promptMode === 'buttons' ? (
      <div className="mtonga-create-actions" data-guide-tour="contribute">
        {kind !== 'issue' && (
          <NewSuggestionButton
            kind="suggestion"
            label={t('mtonga_new')}
            onClick={() => openSuggestionForm('suggestion')}
          />
        )}
        {kind !== 'suggestion' && (
          <NewSuggestionButton
            kind="issue"
            label={t('issue_new')}
            onClick={() => openSuggestionForm('issue')}
          />
        )}
      </div>
    ) : promptMode === 'contribute' ? (
      <p className="mtonga-contribute-hint" data-guide-tour="contribute">
        <button type="button" onClick={() => openSuggestionForm('choose')}>
          <span aria-hidden="true">+</span> {t('mtonga_contribute')}
        </button>
      </p>
    ) : null

  return (
    <div className="mtonga" ref={boardRef}>
      <header className="mtonga__hero">
        <MTongaFlag
          hidden={!active || creating !== null || selected !== null}
        />
        <div className="mtonga__brand">
          <h1 className="mtonga__title">MTONGA</h1>
          <span className="mtonga__kicker">MAKE TON GREAT AGAIN</span>
        </div>
      </header>

      <div className="mtonga-feed-header">
        <form
          className="mtonga-search"
          data-guide-tour="search"
          onSubmit={(event) => {
            event.preventDefault()
            setSearch(query.trim())
          }}
        >
          <SearchIcon />
          <input
            value={query}
            maxLength={120}
            placeholder={t('mtonga_board_search')}
            aria-label={t('mtonga_board_search')}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
            onChange={(event) => setQuery(event.target.value)}
          />
          {query && (
            <button
              type="button"
              aria-label={t('mtonga_clear')}
              onClick={() => {
                setQuery('')
                setSearch('')
              }}
            >
              ×
            </button>
          )}
        </form>
        <button
          type="button"
          className="mtonga-create-button"
          aria-label={t('mtonga_contribute')}
          onClick={() => openSuggestionForm('choose')}
        >
          +
        </button>

        <FeedTabs kind={kind} onChange={selectKind} active={active} />
      </div>

      <div className="mtonga-feed-toolbar">
        {initialLoad ? (
          <span
            key={viewKey}
            className="count-skeleton"
            data-delay={delaySkeleton || undefined}
            aria-hidden="true"
          />
        ) : (
          <h2>
            {t(
              mixedFeed
                ? 'mtonga_cards_count'
                : kind === 'issue'
                  ? 'issue_count'
                  : 'mtonga_count',
              {
                count: mixedFeed
                  ? totals.issues + totals.suggestions
                  : kind === 'issue'
                    ? totals.issues
                    : totals.suggestions,
              },
            )}
          </h2>
        )}
        <label className="mtonga-sort-dropdown">
          <span aria-hidden="true">↑↓</span>
          <select
            value={sort}
            aria-label={t(kind === 'issue' ? 'issue_sort' : 'mtonga_sort')}
            onChange={(event) =>
              selectSort(event.target.value as SuggestionSort)
            }
          >
            <option value="rating">{t('mtonga_sort_rating')}</option>
            <option value="newest">{t('mtonga_sort_newest')}</option>
          </select>
          <svg
            width="12"
            height="8"
            viewBox="0 0 12 8"
            fill="none"
            aria-hidden="true"
          >
            <path d="m1 1 5 5 5-5" stroke="currentColor" strokeWidth="2" />
          </svg>
        </label>
      </div>

      {error ? (
        <div className="mtonga-state">
          <p>{error}</p>
          <button type="button" onClick={() => void feed.load()}>
            {t('mtonga_retry')}
          </button>
        </div>
      ) : initialLoad ? (
        <div
          key={viewKey}
          className="feed-skeleton"
          data-delay={delaySkeleton || undefined}
          role="status"
          aria-label={t('loading')}
        >
          <i />
          <i />
          <i />
          <i />
        </div>
      ) : suggestions.length === 0 ? (
        <div className="mtonga-state mtonga-state--empty">
          <h3>
            {t(
              kind === 'mine'
                ? 'my_contributions_title'
                : kind === 'issue'
                  ? 'issue_empty_title'
                  : 'mtonga_empty_title',
            )}
          </h3>
          <p>
            {search
              ? t(
                  mixedFeed
                    ? 'mtonga_all_empty_search'
                    : kind === 'issue'
                      ? 'issue_empty_search'
                      : 'mtonga_empty_search',
                )
              : t(
                  kind === 'mine'
                    ? 'my_contributions_empty'
                    : kind === 'issue'
                      ? 'issue_empty'
                      : 'mtonga_empty',
                )}
          </p>
          {creationActions}
        </div>
      ) : (
        <>
          <div className="suggestion-list">
            {suggestions.map((suggestion, index) => (
              <SuggestionCard
                key={suggestion.id}
                suggestion={suggestion}
                guideTarget={index === 0}
                onOpen={openCard}
              />
            ))}
          </div>
          {nextCursor && (
            <div
              className="mtonga-load-sentinel"
              ref={loadSentinel}
              aria-live="polite"
            >
              {loadingMore && !loadMoreError && (
                <p className="mtonga-load-more">
                  {t(kind === 'issue' ? 'issue_loading' : 'mtonga_loading')}
                </p>
              )}
              {loadMoreError && (
                <>
                  <p className="mtonga-load-sentinel__error">{loadMoreError}</p>
                  <button type="button" onClick={() => void loadMore()}>
                    {t('mtonga_retry')}
                  </button>
                </>
              )}
            </div>
          )}
          {creationActions}
        </>
      )}

      {creating && (
        <SuggestionWizard
          user={user}
          kind={creating === 'choose' ? undefined : creating}
          onClose={() => setCreating(null)}
          onCheckExisting={checkExistingContributions}
          onCreated={(suggestion) => {
            setCreating(null)
            openCard(suggestion)
            refresh()
          }}
        />
      )}

      {selected !== null && (
        <SuggestionDetail
          user={user}
          miniAppURL={miniAppURL}
          adminModeEnabled={adminModeEnabled}
          key={selected.kind + ':' + selected.id}
          detail={selected}
          preview={suggestions.find(
            (item) => item.id === selected.id && item.kind === selected.kind,
          )}
          onClose={() => setSelected(null)}
          onDeleted={refresh}
          onChanged={(update) => feeds.update(selected.id, update)}
        />
      )}
    </div>
  )
}

function NewSuggestionButton({
  kind,
  label,
  onClick,
}: {
  kind: ContentKind
  label: string
  onClick: () => void
}) {
  return (
    <button
      className={`mtonga__new mtonga__new--${kind}`}
      type="button"
      onClick={onClick}
    >
      <span aria-hidden="true">+</span>
      {label}
    </button>
  )
}

function SearchIcon() {
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
      <path
        d="m16.5 16.5 4 4"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  )
}
