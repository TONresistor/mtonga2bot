import { db } from 'sdk';

// Configuration is in the bot's private DB, never in frontend assets.
export async function configuration() {
  const row = await db.get(
    `SELECT value, (SELECT value FROM settings WHERE key='database_version') AS version,
       (SELECT value FROM settings WHERE key='admin_owner') AS owner,
       (SELECT value FROM settings WHERE key='moderator_ids') AS moderators,
       (SELECT value FROM settings WHERE key='blocked_ids') AS blocked
     FROM settings WHERE key='app'`,
  );
  if (row && row.version !== '1')
    throw new Error('Database setup or migration is incomplete');
  if (!row)
    throw new Error(
      'Serverless configuration missing: run scripts/configure-serverless.js',
    );
  return {
    ...JSON.parse(row.value),
    owner: row.owner ? JSON.parse(row.owner) : null,
    blocked: JSON.parse(row.blocked ?? '[]'),
    moderators: JSON.parse(row.moderators ?? '[]'),
  };
}
export function isAdmin(config, id) {
  return config.admin_ids.includes(id);
}
export function canModerate(config, id) {
  return isAdmin(config, id) || config.moderators.includes(id);
}
export function miniAppURL(config) {
  return `https://t.me/${config.bot_username}`;
}
