import { memo, useEffect, useRef, type RefObject } from 'react'
import {
  contentAuthorAvatarPath,
  type ContentKind,
  type SuggestionComment,
} from '../../api/index'
import { Avatar } from '../../components/Avatar'
import { TelegramIcon } from '../../components/TelegramIcon'
import { useT } from '../../i18n/index'

const LONG_PRESS_MS = 500
const PRESS_TOLERANCE_PX = 10

export const CommentCard = memo(function CommentCard({
  comment,
  bodyRef,
  photoURL,
  contentID,
  kind,
  own,
  adminModeEnabled,
  deleting,
  onDelete,
  onReply,
}: {
  comment: SuggestionComment
  bodyRef?: RefObject<HTMLParagraphElement | null>
  photoURL?: string
  contentID: number
  kind: ContentKind
  own: boolean
  adminModeEnabled: boolean
  deleting: boolean
  onDelete: (item: SuggestionComment) => void
  onReply: (item: SuggestionComment) => void
}) {
  const { t, lang } = useT()
  const pending = comment.id < 0
  const canDelete = !pending && (own || adminModeEnabled)
  const press = useRef<{ timer: number; x: number; y: number } | null>(null)
  const cancelPress = () => {
    if (press.current) window.clearTimeout(press.current.timer)
    press.current = null
  }
  useEffect(() => cancelPress, [])
  const confirmDelete = () => {
    cancelPress()
    if (!canDelete || deleting) return
    window.Telegram?.WebApp?.HapticFeedback?.impactOccurred('light')
    onDelete(comment)
  }
  const date = new Intl.DateTimeFormat(lang, {
    month: 'short',
    day: 'numeric',
  }).format(new Date(comment.created_at))
  return (
    <article
      className="suggestion-comment"
      aria-busy={pending}
      data-can-delete={canDelete || undefined}
      tabIndex={canDelete ? 0 : undefined}
      aria-label={canDelete ? t('admin_confirm_comment_title') : undefined}
      onKeyDown={(event) => {
        if (
          canDelete &&
          event.target === event.currentTarget &&
          (event.key === 'Enter' || event.key === ' ')
        ) {
          event.preventDefault()
          confirmDelete()
        }
      }}
      onPointerDown={(event) => {
        cancelPress()
        if (
          !canDelete ||
          !event.isPrimary ||
          event.button !== 0 ||
          (event.target as Element).closest('button')
        )
          return
        press.current = {
          x: event.clientX,
          y: event.clientY,
          timer: window.setTimeout(confirmDelete, LONG_PRESS_MS),
        }
      }}
      onPointerMove={(event) => {
        const start = press.current
        if (
          start &&
          Math.hypot(event.clientX - start.x, event.clientY - start.y) >
            PRESS_TOLERANCE_PX
        )
          cancelPress()
      }}
      onPointerUp={cancelPress}
      onPointerLeave={cancelPress}
      onPointerCancel={cancelPress}
      onContextMenu={(event) => {
        if (!canDelete || (event.target as Element).closest('button')) return
        event.preventDefault()
        if (event.button === 2 && !press.current) confirmDelete()
      }}
    >
      <Avatar
        name={comment.author_name}
        photoURL={photoURL}
        className="suggestion-comment__avatar"
        path={contentAuthorAvatarPath(kind, contentID, comment.author_id)}
      />
      <div className="suggestion-comment__content">
        <button
          type="button"
          className="suggestion-comment__reply-button"
          aria-label={t('suggestion_reply')}
          disabled={pending}
          onClick={() => onReply(comment)}
        >
          <TelegramIcon name="comment-reply" size={16} />
        </button>
        <strong>{comment.author_name}</strong>
        {comment.reply_to && (
          <div className="suggestion-comment__quote">
            <strong>{comment.reply_to.author_name}</strong>
            <span>{comment.reply_to.body}</span>
          </div>
        )}
        <p ref={bodyRef}>{comment.body}</p>
      </div>
      <time dateTime={comment.created_at}>{pending ? '…' : date}</time>
    </article>
  )
})
