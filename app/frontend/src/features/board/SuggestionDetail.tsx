import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  adminDeleteIssue,
  adminDeleteSuggestion,
  deleteComment as removeComment,
  createIssueComment,
  createSuggestionComment,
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
import { CommentCard } from './CommentCard'
import { suggestionCategoryKey } from './suggestion-categories'
import { contentDeepLink } from './suggestion-links'
import { shareContent } from './suggestion-share'
import { suggestionTagDefinition, suggestionTagLabel } from './suggestion-tags'
import {
  useAutosizeTextarea,
  useConversationScroll,
} from './useConversationLayout'

export function SuggestionDetail({
  miniAppURL,
  adminModeEnabled,
  detail,
  preview,
  onClose,
  onChanged,
  onDeleted,
  user,
}: {
  miniAppURL: string
  adminModeEnabled: boolean
  detail: ContentDetail
  preview?: BoardContent
  onClose: () => void
  onChanged: (update: (item: BoardContent) => BoardContent) => void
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
    sending: commentBusy,
    failedComment,
  } = useSyncExternalStore(detail.subscribe, detail.getSnapshot)
  const [animateEntry] = useState(() => !data)
  const [comment, setComment] = useState('')
  const [replyTo, setReplyTo] = useState<SuggestionComment | null>(null)
  const [actionError, setActionError] = useState('')
  const [subscriptionBusy, setSubscriptionBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [shareBusy, setShareBusy] = useState(false)
  const [adminBusy, setAdminBusy] = useState(false)
  const [deletingCommentID, setDeletingCommentID] = useState<number | null>(
    null,
  )
  const commentRef = useRef<HTMLTextAreaElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [scrollRequest, setScrollRequest] = useState(0)
  useAutosizeTextarea(commentRef, comment, data !== null && !error)
  useConversationScroll(scrollRef, scrollRequest)

  useEffect(() => {
    if (error === 'not found') {
      onClose()
      onDeleted()
    }
  }, [error, onClose, onDeleted])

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
      setActionError(reason instanceof Error ? reason.message : 'error')
    }
  }

  const sendComment = async (retry = false) => {
    if (!data || detail.getSnapshot().sending || (failedComment && !retry))
      return
    const body = retry ? failedComment?.comment.body : comment.trim()
    if (!body) return
    const pending: SuggestionComment = failedComment?.comment ?? {
      id: -1,
      suggestion_id: id,
      author_id: user.id,
      author_name: user.first_name,
      author_handle: user.username,
      body,
      created_at: new Date().toISOString(),
      reply_to: replyTo ?? undefined,
    }
    const after =
      failedComment?.after ??
      data.comments.reduce((max, item) => Math.max(max, item.id), 0)
    setActionError('')
    if (!retry) {
      setComment('')
      setReplyTo(null)
    }
    const changeCount = (delta: number) => (item: BoardContent) => ({
      ...item,
      comment_count: Math.max(0, item.comment_count + delta),
    })
    detail.update(
      (current) => ({
        ...current,
        content: changeCount(1)(current.content),
        comments: [...current.comments, pending],
      }),
      { sending: true, failedComment: undefined },
    )
    onChanged(changeCount(1))
    setScrollRequest((current) => current + 1)
    try {
      const create =
        kind === 'issue' ? createIssueComment : createSuggestionComment
      const result = await create(
        id,
        body,
        pending.reply_to?.id,
        retry ? after : undefined,
      )
      detail.update(
        (current) => ({
          ...current,
          comments: current.comments.map((item) =>
            item.id === -1 ? result.comment : item,
          ),
        }),
        { sending: false },
      )
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('success')
    } catch (reason) {
      detail.update(
        (current) => ({
          ...current,
          content: changeCount(-1)(current.content),
          comments: current.comments.filter((item) => item.id !== -1),
        }),
        { sending: false, failedComment: { comment: pending, after } },
      )
      onChanged(changeCount(-1))
      setActionError(reason instanceof Error ? reason.message : 'error')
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
      setActionError(reason instanceof Error ? reason.message : 'error')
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
      window.setTimeout(() => setCopied(false), 1600)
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
      setActionError(reason instanceof Error ? reason.message : 'error')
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
        setActionError(reason instanceof Error ? reason.message : 'error')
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
  const translations = original?.translations ?? preview?.translations
  const suggestion = original
    ? localizedCard({ ...original, translations }, lang)
    : undefined
  const waitingForTranslation = !!data && !translations
  useEffect(() => {
    if (!waitingForTranslation) return
    const timers = [3000, 8000, 20000].map((delay) =>
      window.setTimeout(() => {
        if (!document.hidden) void detail.refreshTranslation()
      }, delay),
    )
    return () => timers.forEach((timer) => window.clearTimeout(timer))
  }, [detail, waitingForTranslation])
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

  if (error === 'not found') return null

  return (
    <div className="suggestion-detail">
      <div className="suggestion-detail__scroll" ref={scrollRef}>
        {error ? (
          <div className="mtonga-state">
            <p>{error}</p>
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
                      photoURL={
                        item.author_id === user?.id ? user.photo_url : undefined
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
        <div className="suggestion-detail__footer">
          <div className="suggestion-comment-compose">
            {failedComment && (
              <div className="suggestion-comment-compose__reply">
                <span>
                  <small>{failedComment.comment.body}</small>
                </span>
                <button
                  className="comment-retry"
                  type="button"
                  onClick={() => void sendComment(true)}
                >
                  {t('mtonga_retry')}
                </button>
                <button
                  type="button"
                  aria-label={t('cancel')}
                  onClick={() => {
                    if (!comment) {
                      setComment(failedComment.comment.body)
                      setReplyTo(
                        data.comments.find(
                          (item) =>
                            item.id === failedComment.comment.reply_to?.id,
                        ) ?? null,
                      )
                    }
                    detail.update((current) => current, {
                      failedComment: undefined,
                    })
                    setActionError('')
                  }}
                >
                  ×
                </button>
              </div>
            )}
            {replyTo && (
              <div className="suggestion-comment-compose__reply">
                <span>
                  <strong>
                    {t('suggestion_replying_to', { name: replyTo.author_name })}
                  </strong>
                  <small>{replyTo.body}</small>
                </span>
                <button
                  type="button"
                  aria-label={t('suggestion_cancel_reply')}
                  onClick={() => setReplyTo(null)}
                >
                  ×
                </button>
              </div>
            )}
            <textarea
              ref={commentRef}
              value={comment}
              maxLength={1000}
              rows={2}
              placeholder={t('suggestion_comment_ph')}
              onChange={(event) => setComment(event.target.value)}
            />
            <button
              className="suggestion-comment-compose__send"
              type="button"
              disabled={!comment.trim() || commentBusy || !!failedComment}
              aria-label={t('suggestion_comment_send')}
              onClick={() => void sendComment()}
            >
              {commentBusy ? <span>…</span> : <TelegramIcon name="send" />}
            </button>
          </div>
        </div>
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
