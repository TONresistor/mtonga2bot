import { useCallback, useEffect, useState } from 'react'
import {
  createDetailCache,
  type BoardContent,
  type ContentKind,
  type SuggestionSort,
  type WebAppUser,
} from '../../api/index'
import { useCardMotion } from './board-motion'
import { useBoardFeed } from './useBoardFeed'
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
  const [creating, setCreating] = useState<ContentKind | 'choose' | null>(null)
  const [editing, setEditing] = useState<BoardContent | null>(null)
  const [getDetail] = useState(createDetailCache)
  const [selected, setSelected] = useState(() =>
    initialContent ? getDetail(initialContent.kind, initialContent.id) : null,
  )

  const board = useBoardFeed(
    user,
    initialContent?.kind ?? 'all',
    active,
    selected !== null || creating !== null,
    getDetail,
  )
  const {
    kind,
    sort,
    query,
    search,
    setQuery,
    submitSearch,
    resetSearch,
    selectKind,
    selectSort,
  } = board.filters
  const { page, error, loadingMore, loadMoreError } = board.state
  const {
    loading,
    boardRef,
    loadSentinel,
    refresh,
    loadMore,
    viewKey,
    delaySkeleton,
  } = board
  const closeCard = useCallback(() => setSelected(null), [])
  const { fromCard, back } = useCardMotion(boardRef, selected, closeCard)
  const openCard = useCallback(
    (item: BoardContent, card?: HTMLElement) => {
      const detail = getDetail(item.kind, item.id)
      fromCard(detail.getSnapshot().data ? card : undefined)
      setSelected(detail)
    },
    [getDetail, fromCard],
  )
  const mixedFeed = kind === 'all' || kind === 'mine'
  const suggestions = page?.items ?? []
  const nextCursor = page?.next_cursor ?? null

  useEffect(() => {
    if (initialContent !== null) onInitialContentOpened()
  }, [initialContent, onInitialContentOpened])

  const openSuggestionForm = (targetKind: ContentKind | 'choose') => {
    window.Telegram?.WebApp?.HapticFeedback?.impactOccurred('light')
    setCreating(targetKind)
  }

  const checkExistingContributions = () => {
    setCreating(null)
    resetSearch()
    selectKind('all')
    window.requestAnimationFrame(() => {
      boardRef.current?.closest<HTMLElement>('.screen')?.scrollTo({ top: 0 })
    })
  }

  const promptMode = contributionPromptMode({
    query,
    search,
    loading,
    nextCursor,
  })
  const creationActions =
    promptMode === 'buttons' ? (
      <div className="mtonga-create-actions">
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
      <p className="mtonga-contribute-hint">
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
            submitSearch()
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
              onClick={resetSearch}
            >
              ×
            </button>
          )}
        </form>
        <button
          type="button"
          className="mtonga-create-button"
          data-guide-tour="contribute"
          aria-label={t('mtonga_contribute')}
          onClick={() => openSuggestionForm('choose')}
        >
          +
        </button>

        <FeedTabs kind={kind} onChange={selectKind} active={active} />
      </div>

      <div className="mtonga-feed-toolbar">
        {loading ? (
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
                count: page?.total ?? 0,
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
          <button type="button" onClick={() => void board.retry()}>
            {t('mtonga_retry')}
          </button>
        </div>
      ) : loading ? (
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
          onSaved={(suggestion) => {
            setCreating(null)
            openCard(suggestion)
            refresh()
          }}
        />
      )}

      {selected && editing && (
        <SuggestionWizard
          user={user}
          kind={editing.kind}
          editing={editing}
          onClose={() => setEditing(null)}
          onSaved={(content) => {
            selected.update((current) => ({ ...current, content }))
            board.updateCard(content.id, () => content)
            setEditing(null)
          }}
        />
      )}

      {selected !== null && !editing && (
        <SuggestionDetail
          user={user}
          miniAppURL={miniAppURL}
          adminModeEnabled={adminModeEnabled}
          key={selected.kind + ':' + selected.id}
          detail={selected}
          preview={suggestions.find(
            (item) => item.id === selected.id && item.kind === selected.kind,
          )}
          onClose={back}
          onEdit={setEditing}
          onDeleted={refresh}
          onChanged={(update) => board.updateCard(selected.id, update)}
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
