import { authenticated } from './users.js';
import { configuration, isAdmin, canModerate } from './config.js';
import { tasks } from 'sdk';
import { reject } from './validation.js';

export function endpoint(
  action,
  { admin = false, moderation = false, notify = false } = {},
) {
  return async function (input, ctx) {
    const config = await configuration();
    if (config.blocked.includes(ctx?.initData?.user?.id))
      reject('forbidden', 'FORBIDDEN');
    const user = await authenticated(ctx);
    if (admin && !isAdmin(config, user.id)) reject('forbidden', 'FORBIDDEN');
    if (moderation && !canModerate(config, user.id))
      reject('forbidden', 'FORBIDDEN');
    const result = await action(input, {
      user,
      config,
      initData: ctx.initData,
    });
    if (notify && config.notification_mode === 'interactions') {
      try {
        await tasks.enqueue('notifications');
      } catch (error) {
        console.error(
          'Notification enqueue failed; scheduled recovery will retry',
          error,
        );
      }
    }
    return result;
  };
}
