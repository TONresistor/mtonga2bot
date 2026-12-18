import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import * as schema from '../../tgcloud/schema.js';
import { reset, db, overrideAPI, sent } from './sdk.js';
import setup from '../../tgcloud/lib/database/setup.js';
import { membership, message } from '../../tgcloud/lib/bot.js';
import init from '../../tgcloud/endpoints/init.js';
import create from '../../tgcloud/endpoints/createContent.js';
import comment from '../../tgcloud/endpoints/createComment.js';
import deleteContent from '../../tgcloud/endpoints/deleteContent.js';
import deleteComment from '../../tgcloud/endpoints/deleteComment.js';
import resume from '../../tgcloud/endpoints/resumeNotifications.js';

beforeEach(async () => {
  reset(schema);
  await setup({ config: { admin_ids: [99], notification_mode: 'external' } });
});
test('private write-access observations preserve the newest grant/revocation', async () => {
  const at = Math.floor(Date.now() / 1000);
  await message({
    chat: { id: 42, type: 'private' },
    from: { id: 42, first_name: 'User' },
    date: at,
    text: 'Hello',
  });
  await membership({
    chat: { id: 42, type: 'private' },
    from: { id: 42 },
    date: at + 1,
    new_chat_member: { status: 'kicked' },
  });
  await message({
    chat: { id: 42, type: 'private' },
    from: { id: 42 },
    date: at - 1,
    text: 'Old message',
  });
  assert.equal(
    (await db.get('SELECT bot_write_allowed FROM devs WHERE id=42'))
      .bot_write_allowed,
    0,
  );
});

test('start sends the saved banner and localized app button, with a text fallback', async () => {
  const app_url = 'https://example.org/';
  await setup({
    config: { admin_ids: [99], notification_mode: 'external', app_url },
  });
  const start = (language_code) =>
    message({
      chat: { id: 42, type: 'private' },
      from: { id: 42, first_name: 'Alex', language_code },
      date: 1,
      text: '/start invite',
    });
  const photos = [];
  overrideAPI({ sendPhoto: async (input) => photos.push(input) });
  for (const [lang, greeting, label] of [
    ['en', 'Welcome to MTONGA, Alex', 'Open MTONGA'],
    ['ru', 'Добро пожаловать в MTONGA, Alex', 'Открыть MTONGA'],
    ['zh-CN', 'Alex，欢迎来到 MTONGA', '打开 MTONGA'],
  ]) {
    await start(lang);
    const photo = photos.at(-1);
    assert.equal(photo.photo, app_url + 'mtonga-start.jpg');
    assert.ok(photo.caption.startsWith(greeting));
    const button = photo.reply_markup.inline_keyboard[0][0];
    assert.equal(button.text, label);
    assert.equal(button.web_app.url, app_url);
  }
  assert.equal(sent.length, 0);
  overrideAPI({
    sendPhoto: async () => {
      throw Object.assign(new Error('Unavailable image'), { code: 400 });
    },
  });
  await start('en');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, photos[0].caption);
  assert.deepEqual(sent[0].reply_markup, photos[0].reply_markup);
});

test('only the owner can grant moderation, and the grant survives reconfiguration', async () => {
  const ctx = (id) => ({ initData: { user: { id, first_name: 'Test' } } });
  const send = (id, text, extra = {}) =>
    message({
      chat: { type: 'private', id },
      from: { id },
      text,
      date: 1,
      ...extra,
    });
  await db.run("INSERT INTO settings(key,value) VALUES('admin_owner','99')");
  await send(42, '/addadmin 42');
  await send(99, '/addadmin 42', { chat: { type: 'group', id: -1 } });
  await send(99, '/addadmin 42', { forward_origin: { type: 'user' } });
  await send(99, '/addadmin@otherbot 42');
  for (const arg of ['', '0', '-42', '42 43', '1e3', '9007199254740992'])
    await send(99, '/addadmin ' + arg);
  assert.equal((await init({}, ctx(42))).is_admin, false);
  assert.equal(
    await db.get("SELECT value FROM settings WHERE key='moderator_ids'"),
    null,
  );
  await send(99, '/addadmin@MTONGAtestbot 42');
  await send(99, '/addadmin 42');
  assert.match(sent.at(-1).text, /Already/);
  await setup({ config: { admin_ids: [99], notification_mode: 'external' } });
  assert.equal((await init({}, ctx(42))).is_admin, true);
  await send(42, '/addadmin 43');
  assert.equal((await init({}, ctx(43))).is_admin, false);
  assert.deepEqual(
    JSON.parse(
      (await db.get("SELECT value FROM settings WHERE key='moderator_ids'"))
        .value,
    ),
    [42],
  );
  await assert.rejects(resume({}, ctx(42)), /forbidden/);
  const { issue } = await create(
    {
      kind: 'issue',
      title: 'Issue',
      problem: 'Problem',
      why_it_matters: 'Why',
      tags: ['telegram'],
    },
    ctx(43),
  );
  const target = { kind: 'issue', id: issue.id };
  const reply = await comment({ ...target, body: 'Comment' }, ctx(43));
  await deleteComment({ id: reply.comment.id }, ctx(42));
  await deleteContent(target, ctx(42));
  assert.equal(
    (
      await db.get(
        'SELECT COUNT(*) AS n FROM admin_actions WHERE admin_dev_id=42',
      )
    ).n,
    2,
  );
});

test('private owner commands block and unblock only the requested Telegram ID', async () => {
  await db.run(
    "INSERT INTO settings(key,value) VALUES('admin_owner','99'),('moderator_ids','[51]')",
  );
  const send = (id, text, extra = {}) =>
    message({ chat: { type: 'private', id }, from: { id }, text, ...extra });
  const open = (id) =>
    init({}, { initData: { user: { id, first_name: 'Test' } } });
  await send(51, '/ban 42');
  await send(99, '/ban 42', { chat: { type: 'group', id: -1 } });
  await send(99, '/ban 42', { forward_origin: { type: 'user' } });
  await send(99, '/ban@otherbot 42');
  assert.equal(sent.length, 0);
  await send(99, '/ban 99');
  await open(99);
  await send(99, '/ban 42 43');
  await open(42);
  await send(99, '/ban@MTONGAtestbot 42');
  await send(99, '/ban 42');
  assert.match(sent.at(-1).text, /Already banned/);
  await send(99, '/ban 43');
  await send(51, '/unban 42');
  await assert.rejects(open(42), /forbidden/);
  await send(99, '/unban 42');
  await open(42);
  await assert.rejects(open(43), /forbidden/);
  await send(99, '/unban 43');
  await send(99, '/unban 43');
  assert.match(sent.at(-1).text, /Not banned/);
  await open(43);
});
