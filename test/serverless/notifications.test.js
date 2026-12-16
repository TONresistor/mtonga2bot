import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import * as schema from '../../tgcloud/schema.js';
import { reset, db, sent, overrideAPI, queued } from './sdk.js';
import setup from '../../tgcloud/lib/database/setup.js';
import create from '../../tgcloud/endpoints/createContent.js';
import init from '../../tgcloud/endpoints/init.js';
import notifications from '../../tgcloud/tasks/notifications.js';
import comment from '../../tgcloud/endpoints/createComment.js';
import list from '../../tgcloud/endpoints/listContent.js';
import { drain } from '../../tgcloud/lib/notifications/queue.js';
const input = {
  kind: 'suggestion',
  title: 'TON',
  what_we_want: 'What',
  why_it_matters: 'Why',
  how_to_achieve: 'How',
  tags: ['telegram'],
};
const config = {
  admin_ids: [99],
  bot_username: 'MTONGAtestbot',
  notification_mode: 'external',
};
beforeEach(async () => {
  reset(schema);
  await setup({ config });
  await create(input, { initData: { user: { id: 42, first_name: 'Author' } } });
  assert.equal(queued.shift()?.name, 'translateCard');
});
test('overlapping invocations claim and send a delivery only once', async () => {
  await Promise.all([drain(config), drain(config)]);
  assert.equal(sent.length, 1);
  assert.equal(
    (await db.get('SELECT status FROM notification_deliveries')).status,
    'sent',
  );
});
test('init leaves interaction notifications queued for a later interaction', async () => {
  const interactionConfig = { ...config, notification_mode: 'interactions' };
  await setup({ config: interactionConfig });
  const result = await init(
    {},
    {
      initData: {
        user: { id: 42, first_name: 'Author' },
        auth_date: Math.floor(Date.now() / 1000),
      },
    },
  );
  assert.equal(result.user.id, 42);
  assert.equal(
    (await db.get('SELECT status FROM notification_deliveries')).status,
    'pending',
  );
  assert.equal(sent.length, 0);
});
test('429 persists future retry and prevents another invocation from flooding Telegram', async () => {
  overrideAPI({
    sendMessage: async () => {
      throw Object.assign(new Error('Too many requests'), {
        code: 429,
        parameters: { retry_after: 60 },
      });
    },
  });
  const before = Date.now();
  await drain(config);
  const row = await db.get('SELECT * FROM notification_deliveries');
  assert.equal(row.status, 'pending');
  assert.equal(row.attempts, 0);
  assert.ok(row.available_at >= before + 60000);
  overrideAPI({});
  await drain(config);
  assert.equal(sent.length, 0);
  await db.run('UPDATE notification_deliveries SET available_at=0; ');
  await db.run(
    "UPDATE settings SET value='0' WHERE key='notification_send_after'",
  );
  await drain(config);
  assert.equal(sent.length, 1);
});
test('expired leases recover after an interrupted invocation', async () => {
  await db.run(
    "UPDATE notification_deliveries SET status='processing',lease_until=1,lease_token='old'",
  );
  await drain(config);
  assert.equal(sent.length, 1);
});
test('revoked admin eligibility cancels a queued admin notification', async () => {
  await drain({ ...config, admin_ids: [] });
  assert.equal(sent.length, 0);
  assert.equal(
    (await db.get('SELECT status FROM notification_deliveries')).status,
    'cancelled',
  );
});
test('blocked bot recipients become dead without an endless retry loop', async () => {
  overrideAPI({
    sendMessage: async () => {
      throw Object.assign(new Error('blocked'), { code: 403 });
    },
  });
  await drain(config);
  assert.equal(
    (await db.get('SELECT status FROM notification_deliveries')).status,
    'dead',
  );
  assert.equal(
    (await db.get('SELECT bot_write_allowed FROM devs WHERE id=99'))
      .bot_write_allowed,
    0,
  );
});

test('writes enqueue delivery and reads never wait for the Bot API', async () => {
  await setup({ config: { ...config, notification_mode: 'interactions' } });
  const context = { initData: { user: { id: 43, first_name: 'Reader' } } };
  const page = await list({}, context);
  assert.equal(queued.length, 0);
  await comment(
    { kind: 'suggestion', id: page.items[0].id, body: 'Hello' },
    context,
  );
  assert.equal(sent.length, 0);
  assert.equal(queued.length, 1);
  assert.equal(queued[0].name, 'notifications');
  await notifications();
  assert.equal(sent.length, 1);
  assert.ok(queued.at(-1).options.delay >= 1);
});
test('background delivery respects retry_after and external mode', async () => {
  await notifications();
  assert.equal(sent.length, 0);
  await setup({ config: { ...config, notification_mode: 'interactions' } });
  overrideAPI({
    sendMessage: async () => {
      throw Object.assign(new Error('Slow down'), {
        code: 429,
        parameters: { retry_after: 60 },
      });
    },
  });
  await notifications();
  assert.equal(queued.length, 1);
  assert.equal(queued[0].options.delay, 60);
});

test('moderators receive the same new card alerts once, without global comment alerts', async () => {
  await db.run(
    "INSERT INTO settings(key,value) VALUES('moderator_ids','[99,51,52]')",
  );
  const settings = { ...config, moderators: [99, 51, 52] };
  const ctx = (id) => ({ initData: { user: { id, first_name: 'Author' } } });
  for (const [kind, author] of [
    ['suggestion', 43],
    ['issue', 44],
  ]) {
    const card = (
      await create({ ...input, kind, problem: 'Problem' }, ctx(author))
    )[kind];
    const rows = await db.all(
      'SELECT recipient_dev_id,text FROM notification_deliveries WHERE content_id=:id ORDER BY recipient_dev_id',
      { ':id': card.id },
    );
    assert.deepEqual(
      rows.map((row) => row.recipient_dev_id),
      [51, 52, 99],
    );
    assert.equal(new Set(rows.map((row) => row.text)).size, 1);
    await comment({ kind, id: card.id, body: 'Hello' }, ctx(author + 20));
  }
  assert.equal(
    (
      await db.get(
        'SELECT COUNT(*) AS n FROM notification_deliveries WHERE comment_id IS NOT NULL AND recipient_dev_id IN (51,52)',
      )
    ).n,
    0,
  );
  await db.run(
    "UPDATE notification_deliveries SET status='cancelled' WHERE audience<>'moderator'",
  );
  for (let i = 0; i < 4; i++) {
    await db.run(
      "UPDATE settings SET value='0' WHERE key='notification_send_after'",
    );
    await drain({ ...settings, moderators: [51] }, { limit: 1 });
  }
  assert.deepEqual(
    sent.map((item) => item.chat_id),
    [51, 51],
  );
  assert.match(sent[0].text, /New suggestion/);
  assert.match(sent[1].text, /New issue/);
});
