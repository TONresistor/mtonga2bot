import { db } from 'sdk';
import { miniAppURL, canModerate } from './config.js';

export async function init(_input, { user, config, initData }) {
  const start = initData.start_param ?? '';
  const target = /^(suggestion|issue)_([1-9][0-9]*)$/.exec(start);
  const row = await db.get(
    `SELECT bot_write_allowed, EXISTS(
       SELECT 1 FROM suggestions WHERE id=:card AND kind=:kind AND deleted_at IS NULL
     ) AS visible FROM devs WHERE id=:id`,
    {
      ':id': user.id,
      ':card': target?.[2] ?? null,
      ':kind': target?.[1] ?? null,
    },
  );
  return {
    user: { ...user, allows_write_to_pm: !!row.bot_write_allowed },
    start_param: target && !row.visible ? '' : start,
    mini_app_url: miniAppURL(config),
    is_admin: canModerate(config, user.id),
  };
}
