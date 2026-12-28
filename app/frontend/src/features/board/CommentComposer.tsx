import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import {
  createIssueComment,
  createSuggestionComment,
  type ContentDetail,
  type WebAppUser,
  type SuggestionComment,
  type BoardContent,
} from '../../api/index'
import { errorMessage } from '../../api/serverless'
import { TelegramIcon } from '../../components/TelegramIcon'
import { useT } from '../../i18n/index'
import { useAutosizeTextarea } from './useConversationLayout'
import { motionEnabled } from './board-motion'

const PENDING_COMMENT_ID = -1
const COMMENT_MAX_LENGTH = 1000

export function CommentComposer({
  detail,
  user,
  commentRef,
  pendingBodyRef,
  replyTo,
  setReplyTo,
  setActionError,
  onChanged,
  onSend,
}: {
  detail: ContentDetail
  user: WebAppUser
  commentRef: RefObject<HTMLTextAreaElement | null>
  pendingBodyRef: RefObject<HTMLParagraphElement | null>
  replyTo: SuggestionComment | null
  setReplyTo: (item: SuggestionComment | null) => void
  setActionError: (message: string) => void
  onChanged: (update: (item: BoardContent) => BoardContent) => void
  onSend: () => void
}) {
  const { t } = useT()
  const { kind, id } = detail
  const [comment, setComment] = useState('')
  const [closingReply, setClosingReply] = useState<SuggestionComment | null>(
    null,
  )
  const quote = replyTo ?? closingReply
  const retryText = useRef<HTMLElement>(null)
  const failedOrigin = useRef<DOMRect | undefined>(undefined)
  const { data, sending: commentBusy, failedComment } = detail.getSnapshot()
  useAutosizeTextarea(commentRef, comment, true)
  useLayoutEffect(() => {
    const start = failedOrigin.current
    failedOrigin.current = undefined
    const text = retryText.current
    if (!start || !text || !motionEnabled()) return
    const end = text.getBoundingClientRect()
    if (start.top < 0 || start.top > end.bottom || !start.width) return
    const x = start.left - end.left
    const y = start.top - end.top + (20 - end.height) / 2
    text.animate(
      [
        {
          transform: `translate(${x}px, ${y}px) scale(${15 / 13})`,
          color: 'var(--text)',
        },
        { transform: 'none', color: 'var(--subtitle)' },
      ],
      { duration: 210, easing: 'cubic-bezier(.25,.08,.25,1)' },
    )
  }, [failedComment])
  if (!data) return null
  const sendComment = async (retry = false) => {
    if (!data || detail.getSnapshot().sending || (failedComment && !retry))
      return
    const body = retry ? failedComment?.comment.body : comment.trim()
    if (!body) return
    const pending: SuggestionComment = failedComment?.comment ?? {
      id: PENDING_COMMENT_ID,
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
    onSend()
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
            item.id === PENDING_COMMENT_ID ? result.comment : item,
          ),
        }),
        { sending: false },
      )
      window.Telegram?.WebApp?.HapticFeedback?.notificationOccurred('success')
    } catch (reason) {
      failedOrigin.current = pendingBodyRef.current?.getBoundingClientRect()
      detail.update(
        (current) => ({
          ...current,
          content: changeCount(-1)(current.content),
          comments: current.comments.filter(
            (item) => item.id !== PENDING_COMMENT_ID,
          ),
        }),
        { sending: false, failedComment: { comment: pending, after } },
      )
      onChanged(changeCount(-1))
      setActionError(errorMessage(reason))
    }
  }

  return (
    <div className="suggestion-detail__footer">
      <div className="suggestion-comment-compose">
        {failedComment && (
          <div className="suggestion-comment-compose__reply">
            <span>
              <small ref={retryText}>{failedComment.comment.body}</small>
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
                      (item) => item.id === failedComment.comment.reply_to?.id,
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
        <div
          className="suggestion-comment-compose__quote"
          inert={!replyTo}
          onTransitionEnd={(event) => {
            if (event.propertyName === 'grid-template-rows')
              setClosingReply(null)
          }}
        >
          <div>
            {quote && (
              <div className="suggestion-comment-compose__reply">
                <span>
                  <strong>
                    {t('suggestion_replying_to', { name: quote.author_name })}
                  </strong>
                  <small>{quote.body}</small>
                </span>
                <button
                  type="button"
                  aria-label={t('suggestion_cancel_reply')}
                  onClick={() => {
                    if (motionEnabled()) setClosingReply(replyTo)
                    setReplyTo(null)
                  }}
                >
                  ×
                </button>
              </div>
            )}
          </div>
        </div>
        <textarea
          ref={commentRef}
          value={comment}
          maxLength={COMMENT_MAX_LENGTH}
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
  )
}
