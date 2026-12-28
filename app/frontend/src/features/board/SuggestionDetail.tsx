import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  adminDeleteIssue,
  adminDeleteSuggestion,
  deleteComment as removeComment,
  localizedCard,
  type ContentDetail,
  setIssueSubscription,
  setSuggestionSubscription,
  voteIssue,
  voteSuggestion,
  type BoardContent,
  type SuggestionComment,
  type WebAppUser,
} from '../../api/index'
import { TelegramIcon } from '../../components/TelegramIcon'
import { useT, type TKey } from '../../i18n/index'
import { useNotificationAccess } from '../notifications/NotificationAccess'
import { contentErrorCode, errorMessage } from '../../api/serverless'
import { CommentComposer } from './CommentComposer'
import { CommentCard } from './CommentCard'
import { captureOrder } from './board-motion'
import { suggestionCategoryKey } from './suggestion-categories'
import { contentDeepLink } from './suggestion-links'
import { shareContent } from './suggestion-share'
import { suggestionTagDefinition, suggestionTagLabel } from './suggestion-tags'
import { useConversationScroll } from './useConversationLayout'
import './discussion-motion.css'

const COPY_FEEDBACK_MS = 1600
const TRANSLATION_REFRESH_MS = [3000, 8000, 20000]

export function SuggestionDetail({
  miniAppURL,
  adminModeEnabled,
  detail,
  preview,
  onClose,
  onChanged,
  onDeleted,
  onEdit,
  user,
}: {
  miniAppURL: string
  adminModeEnabled: boolean
  detail: ContentDetail
  preview?: BoardContent
  onClose: () => void
  onChanged: (update: (item: BoardContent) => BoardContent) => void
  onEdit: (item: BoardContent) => void
  onDeleted: () => void
  user: WebAppUser
}) {
  const { t, lang } = useT()
  const notificationAccess = useNotificationAccess()
  const { kind, id, load } = detail
  const {
    data,
    error,
    voting: voteBusy,
  } = useSyncExternalStore(detail.subscribe, detail.getSnapshot)
  const [expired, setExpired] = useState(false)
  const deadline =
    data && data.content.author_id === user.id
      ? Date.parse(data.content.created_at) + 3600000
      : 0
  useEffect(() => {
    if (!deadline) return
    const timer = window.setTimeout(
      () => setExpired(true),
      Math.max(0, deadline - Date.now()),
    )
    return () => window.clearTimeout(timer)
  }, [deadline])
  const [animateEntry] = useState(() => !data)
  const [replyTo, setReplyTo] = useState<SuggestionComment | null>(null)
  const [pressedVote, setPressedVote] = useState<-1 | 1>()
  const [actionError, setActionError] = useState('')
  const [subscriptionBusy, setSubscriptionBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [shareBusy, setShareBusy] = useState(false)
  const [adminBusy, setAdminBusy] = useState(false)
  const [deletingCommentID, setDeletingCommentID] = useState<number | null>(
    null,
  )
  const commentRef = useRef<HTMLTextAreaElement>(null)
  const pendingBodyRef = useRef<HTMLParagraphElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const closeCommentGap = useRef<ReturnType<typeof captureOrder>>(undefined)
  const [scrollRequest, setScrollRequest] = useState(0)
  useConversationScroll(scrollRef, scrollRequest)

  useLayoutEffect(() => {
    closeCommentGap.current?.()
    closeCommentGap.current = undefined
  }, [data?.comments])

  const unavailable = contentErrorCode(error) === 'NOT_FOUND'
  useEffect(() => {
    if (unavailable) {
      onClose()
      onDeleted()
    }
  }, [unavailable, onClose, onDeleted])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    document.documentElement.classList.add('modal-open')
    const tg = window.Telegram?.WebApp
    tg?.BackButton.show()
    tg?.BackButton.onClick(onClose)
    return () => {
      document.documentElement.classList.remove('modal-open')
      tg?.BackButton.offClick(onClose)
      tg?.BackButton.hide()
    }
  }, [onClose])

  const vote = async (value: -1 | 1) => {
    if (!data || detail.getSnapshot().voting) return
    const before = data.content
    const next = before.user_vote === value ? 0 : value
    const apply = (
      { upvotes, downvotes, score, user_vote }: BoardContent,
      voting: boolean,
    ) => {
      const update = (item: BoardContent) => ({
        ...item,
        upvotes,
        downvotes,
        score,
        user_vote,
      })
      detail.update(
        (current) => ({ ...current, content: update(current.content) }),
        { voting },
      )
      onChanged(update)
    }
    setActionError('')
    setPressedVote(value)
    apply(
      {
        ...before,
        user_vote: next,
        score: before.score + next - before.user_vote,
        upvotes:
          before.upvotes + Number(next === 1) - Number(before.user_vote === 1),
        downvotes:
          before.downvotes +
          Number(next === -1) -
          Number(before.user_vote === -1),
      },
      true,
    )
    window.Telegram?.WebApp?.HapticFeedback?.selectionChanged()
    try {
      const result =
        kind === 'issue'
          ? (await voteIssue(id, next)).issue
          : (await voteSuggestion(id, next)).suggestion
      apply(result, false)
    } catch (reason) {
      apply(before, false)
      setActionError(errorMessage(reason))
    }
  }

  const toggleSubscription = async () => {
    if (!data || subscriptionBusy) return
    const next = !data.content.subscribed
    if (next) notificationAccess.request()
    setSubscriptionBusy(true)
    setActionError('')
    try {
      const content =
        kind === 'issue'
          ? (await setIssueSubscription(id, next)).issue
          : (await setSuggestionSubscription(id, next)).suggestion
      detail.update((current) => ({
        ...current,
        content: { ...current.content, subscribed: content.subscribed },
      }))
      window.Telegram?.WebApp?.HapticFeedback?.selectionChanged()
    } catch (reason) {
      setActionError(errorMessage(reason))
    } finally {
      setSubscriptionBusy(false)
    }
  }

  const copyLink = async () => {
    const url = contentDeepLink(kind, id, miniAppURL)
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), COPY_FEEDBACK_MS)
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('success')
    } catch {
      setActionError(t('suggestion_copy_failed'))
    }
  }

  const share = async () => {
    if (!data || shareBusy) return
    const currentContent = data.content
    setShareBusy(true)
    setActionError('')
    try {
      await shareContent(
        kind,
        currentContent.id,
        currentContent.title,
        miniAppURL,
      )
    } finally {
      setShareBusy(false)
    }
  }

  const deleteSuggestion = async () => {
    if (!data || !adminModeEnabled || adminBusy) return
    const confirmed = await confirmAdminAction(
      t(
        kind === 'issue'
          ? 'admin_confirm_issue_title'
          : 'admin_confirm_suggestion_title',
      ),
      t(kind === 'issue' ? 'admin_confirm_issue' : 'admin_confirm_suggestion'),
      t('admin_delete'),
      t('cancel'),
    )
    if (!confirmed) return
    setAdminBusy(true)
    setActionError('')
    try {
      if (kind === 'issue') await adminDeleteIssue(id)
      else await adminDeleteSuggestion(id)
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('success')
      detail.clear()
      onDeleted()
      onClose()
    } catch (reason) {
      setActionError(errorMessage(reason))
    } finally {
      setAdminBusy(false)
    }
  }

  const deleteComment = useCallback(
    async (item: SuggestionComment) => {
      const own = item.author_id === user?.id
      if (!data || (!own && !adminModeEnabled) || deletingCommentID !== null)
        return
      const commentID = item.id
      const confirmed = await confirmAdminAction(
        t('admin_confirm_comment_title'),
        own
          ? [...item.body].slice(0, 120).join('')
          : t('admin_confirm_comment'),
        t('admin_delete'),
        t('cancel'),
      )
      if (!confirmed) return
      setDeletingCommentID(commentID)
      setActionError('')
      try {
        await removeComment(commentID)
        closeCommentGap.current = captureOrder(
          scrollRef.current,
          '.suggestion-comment',
        )
        detail.update((current) =>
          !current.comments.some((entry) => entry.id === commentID)
            ? current
            : {
                content: {
                  ...current.content,
                  comment_count: Math.max(0, current.content.comment_count - 1),
                },
                comments: current.comments
                  .filter((item) => item.id !== commentID)
                  .map((item) =>
                    item.reply_to?.id === commentID
                      ? { ...item, reply_to: undefined }
                      : item,
                  ),
              },
        )
        if (replyTo?.id === commentID) setReplyTo(null)
        window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('success')
        onChanged((item) => ({
          ...item,
          comment_count: Math.max(0, item.comment_count - 1),
        }))
      } catch (reason) {
        setActionError(errorMessage(reason))
      } finally {
        setDeletingCommentID(null)
      }
    },
    [
      data,
      user.id,
      adminModeEnabled,
      deletingCommentID,
      t,
      detail,
      replyTo,
      onChanged,
    ],
  )
  const reply = useCallback((item: SuggestionComment) => {
    setReplyTo(item)
    window.Telegram?.WebApp?.HapticFeedback?.selectionChanged()
    window.requestAnimationFrame(() => commentRef.current?.focus())
  }, [])

  const original = data?.content ?? preview
  const translations = original?.translations
  const suggestion = original
    ? localizedCard({ ...original, translations }, lang)
    : undefined
  const waitingForTranslation = !!data && !translations
  useEffect(() => {
    if (!waitingForTranslation) return
    const timers = TRANSLATION_REFRESH_MS.map((delay) =>
      window.setTimeout(() => {
        if (!document.hidden) void detail.refreshTranslation()
      }, delay),
    )
    return () => timers.forEach((timer) => window.clearTimeout(timer))
  }, [detail, waitingForTranslation, original?.body, original?.title])
  useEffect(() => {
    if (translations && preview && !preview.translations) {
      onChanged((item) => ({ ...item, translations }))
    }
  }, [translations, preview, onChanged])
  const subscribed = suggestion?.subscribed ?? false
  const author = suggestion
    ? suggestion.author_handle
      ? `@${suggestion.author_handle}`
      : suggestion.author_name
    : ''
  const date = suggestion
    ? new Intl.DateTimeFormat(lang, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(new Date(suggestion.created_at))
    : ''

  if (unavailable) return null

  return (
    <div className="suggestion-detail">
      <div className="suggestion-detail__scroll" ref={scrollRef}>
        {error ? (
          <div className="mtonga-state">
            <p>{error.message}</p>
            <button type="button" onClick={load}>
              {t('mtonga_retry')}
            </button>
          </div>
        ) : !suggestion ? (
          <div
            className="detail-skeleton"
            role="status"
            aria-label={t('loading')}
          />
        ) : (
          <div
            className="suggestion-detail__content"
            data-enter={animateEntry || undefined}
          >
            <h1>{suggestion.title}</h1>
            <p className="suggestion-detail__author">
              {author} · {date}
              {suggestion.edited && ' · ' + t('edit_label')}
            </p>

            <div className="suggestion-detail__tags">
              {suggestion.kind === 'suggestion' && (
                <span
                  className={`suggestion-detail__status suggestion-detail__status--${suggestion.status}`}
                >
                  {t(`mtonga_status_${suggestion.status}` as TKey)}
                </span>
              )}
              {(suggestion.tags ?? []).length > 0 ? (
                (suggestion.tags ?? []).map((tag) => {
                  const definition = suggestionTagDefinition(tag)
                  return (
                    <span key={tag}>
                      {definition && (
                        <TelegramIcon name={definition.icon} size={16} />
                      )}
                      {suggestionTagLabel(tag)}
                    </span>
                  )
                })
              ) : (
                <span>{t(suggestionCategoryKey(suggestion.category))}</span>
              )}
            </div>

            <article className="suggestion-detail__body">
              <SuggestionSection
                body={
                  suggestion.kind === 'issue'
                    ? suggestion.problem
                    : suggestion.what_we_want || suggestion.body
                }
              />
              {suggestion.why_it_matters && (
                <SuggestionSection
                  title={t('suggestion_section_why')}
                  body={suggestion.why_it_matters}
                />
              )}
              {suggestion.kind === 'suggestion' &&
                suggestion.how_to_achieve && (
                  <SuggestionSection
                    title={t('suggestion_section_how')}
                    body={suggestion.how_to_achieve}
                  />
                )}
            </article>

            <div className="suggestion-detail__actions">
              <button
                type="button"
                className={
                  suggestion.user_vote === 1
                    ? 'suggestion-detail__action--on'
                    : ''
                }
                disabled={!data || voteBusy}
                aria-busy={!!voteBusy && pressedVote === 1}
                onClick={() => vote(1)}
              >
                <TelegramIcon name="thumb-up" size={20} /> {suggestion.upvotes}
              </button>
              <button
                type="button"
                className={
                  suggestion.user_vote === -1
                    ? 'suggestion-detail__action--on'
                    : ''
                }
                disabled={!data || voteBusy}
                aria-busy={!!voteBusy && pressedVote === -1}
                onClick={() => vote(-1)}
              >
                <TelegramIcon name="thumb-down" size={20} />{' '}
                {suggestion.downvotes}
              </button>
              <button
                type="button"
                disabled={!data || subscriptionBusy}
                onClick={() => void toggleSubscription()}
              >
                <TelegramIcon
                  name={subscribed ? 'unsubscribe' : 'subscribe'}
                  size={20}
                />
                {t(
                  subscribed ? 'suggestion_subscribed' : 'suggestion_subscribe',
                )}
              </button>
              <button type="button" onClick={() => void copyLink()}>
                <TelegramIcon name="link" size={20} />
                {t(copied ? 'suggestion_copied' : 'suggestion_copy_link')}
              </button>
              <button
                className="suggestion-detail__share"
                type="button"
                disabled={!data || shareBusy}
                aria-label={t(
                  kind === 'issue' ? 'issue_share' : 'suggestion_share',
                )}
                onClick={() => void share()}
              >
                <TelegramIcon name="share" size={20} />
              </button>
              {data && !expired && Date.now() < deadline && (
                <button type="button" onClick={() => onEdit(data.content)}>
                  {t('edit_action')}
                </button>
              )}
              {adminModeEnabled && (
                <button
                  className="suggestion-detail__admin-delete"
                  type="button"
                  disabled={!data || adminBusy}
                  onClick={() => void deleteSuggestion()}
                >
                  {t(
                    kind === 'issue'
                      ? 'admin_delete_issue'
                      : 'admin_delete_suggestion',
                  )}
                </button>
              )}
            </div>

            {actionError && (
              <p className="suggestion-form__error">{actionError}</p>
            )}

            <section className="suggestion-comments">
              <h2>
                {t('mtonga_comments')}
                {suggestion.comment_count > 0 && (
                  <span> {suggestion.comment_count}</span>
                )}
              </h2>

              {!data ? (
                <div
                  role="status"
                  aria-label={t('loading')}
                  className="feed-skeleton"
                >
                  {suggestion.comment_count > 0 && <i />}
                </div>
              ) : data.comments.length === 0 ? (
                <p className="suggestion-comments__empty">
                  {t('suggestion_no_comments')}
                </p>
              ) : (
                <div className="suggestion-comments__list">
                  {data.comments.map((item) => (
                    <CommentCard
                      key={item.id}
                      comment={item}
                      bodyRef={item.id < 0 ? pendingBodyRef : undefined}
                      photoURL={
                        item.author_id === user?.id
                          ? user.photo_url
                          : item.author_photo_url
                      }
                      contentID={suggestion.id}
                      kind={kind}
                      adminModeEnabled={adminModeEnabled}
                      own={item.author_id === user?.id}
                      deleting={deletingCommentID !== null}
                      onDelete={deleteComment}
                      onReply={reply}
                    />
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
      {suggestion && data && !error && (
        <CommentComposer
          detail={detail}
          user={user}
          commentRef={commentRef}
          pendingBodyRef={pendingBodyRef}
          replyTo={replyTo}
          setReplyTo={setReplyTo}
          setActionError={setActionError}
          onChanged={onChanged}
          onSend={() => setScrollRequest((current) => current + 1)}
        />
      )}
    </div>
  )
}

function SuggestionSection({ title, body }: { title?: string; body: string }) {
  return (
    <section className="suggestion-detail__section">
      {title && <h2>{title}</h2>}
      <p>{body}</p>
    </section>
  )
}

function confirmAdminAction(
  title: string,
  message: string,
  destructiveLabel: string,
  cancelLabel: string,
): Promise<boolean> {
  const tg = window.Telegram?.WebApp
  if (!tg?.showPopup)
    return Promise.resolve(window.confirm(`${title}\n\n${message}`))
  return new Promise((resolve) => {
    tg.showPopup?.(
      {
        title,
        message,
        buttons: [
          { id: 'cancel', type: 'cancel', text: cancelLabel },
          { id: 'delete', type: 'destructive', text: destructiveLabel },
        ],
      },
      (buttonID) => resolve(buttonID === 'delete'),
    )
  })
}
