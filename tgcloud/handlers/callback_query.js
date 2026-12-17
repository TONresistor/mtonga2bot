import { api, db } from 'sdk';
import { configuration, miniAppURL } from '../lib/config.js';
import { invalidateFeed } from '../lib/content/read.js';

export default async function callback(query) {
  const match = /^restore:([1-9][0-9]*)$/.exec(query.data ?? '');
  if (!match) return;
  const config = await configuration();
  const answer = (text) =>
    api.answerCallbackQuery({ callback_query_id: query.id, text });
  const { owner } = config;
  if (
    !owner ||
    query.from?.id !== owner ||
    query.message?.chat?.type !== 'private' ||
    query.message.chat.id !== owner
  )
    return answer('Owner only');

  const action = await db.get(
    `SELECT a.entity_type AS type,a.entity_id AS id FROM admin_actions a
      JOIN notification_deliveries n ON n.event_key='restore:'||a.id AND n.audience='owner'
      WHERE a.id=:action AND n.recipient_dev_id=:owner AND a.action='delete_'||a.entity_type`,
    { ':action': Number(match[1]), ':owner': owner },
  );
  if (!action) return answer('Unavailable');
  const comment = action.type === 'comment';
  const parent = comment
    ? await db.get(
        `SELECT s.id,s.kind FROM suggestion_comments c JOIN suggestions s ON s.id=c.suggestion_id
         WHERE c.id=:id AND s.deleted_at IS NULL`,
        { ':id': action.id },
      )
    : { id: action.id, kind: action.type };
  if (!parent) return answer('Restore the post first');

  const result = await db.run(
    `UPDATE ${comment ? 'suggestion_comments' : 'suggestions'} SET deleted_at=NULL,deleted_by=NULL
     WHERE id=:id AND deleted_at IS NOT NULL
       AND :owner=CAST((SELECT value FROM settings WHERE key='admin_owner') AS INTEGER)
       AND :action=(SELECT MAX(id) FROM admin_actions WHERE entity_type=:type AND entity_id=:id)
       AND ${comment ? 'EXISTS(SELECT 1 FROM suggestions WHERE id=suggestion_id AND deleted_at IS NULL)' : 'kind=:type'}
     RETURNING id`,
    {
      ':id': action.id,
      ':action': Number(match[1]),
      ':type': action.type,
      ':owner': owner,
    },
  );
  if (!result.rows.length) return answer('Already restored or outdated');
  await invalidateFeed();
  await answer('Restored');
  await api.editMessageReplyMarkup({
    chat_id: owner,
    message_id: query.message.message_id,
    reply_markup: {
      inline_keyboard: [
        [
          {
            text: 'Restored · Open post',
            url: `${miniAppURL(config)}?startapp=${parent.kind}_${parent.id}`,
          },
        ],
      ],
    },
  });
}
