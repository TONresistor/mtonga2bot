import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import * as schema from '../../tgcloud/schema.js';
import { reset, db, overrideAPI, sent } from './sdk.js';
import setup from '../../tgcloud/lib/database/setup.js';
import { membership, message } from '../../tgcloud/lib/bot.js';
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
