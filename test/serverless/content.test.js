import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import * as schema from '../../tgcloud/schema.js';
import { reset, queued, db, sqlite, api, cache, overrideAPI } from './sdk.js';
import setup from '../../tgcloud/lib/database/setup.js';
import edit from '../../tgcloud/endpoints/editContent.js';
import create from '../../tgcloud/endpoints/createContent.js';
import comment from '../../tgcloud/endpoints/createComment.js';
import remove from '../../tgcloud/endpoints/deleteContent.js';
import removeComment from '../../tgcloud/endpoints/deleteComment.js';
import list from '../../tgcloud/endpoints/listContent.js';
import vote from '../../tgcloud/endpoints/voteContent.js';
import subscribe from '../../tgcloud/endpoints/subscribeContent.js';
import init from '../../tgcloud/endpoints/init.js';
import translateCard from '../../tgcloud/tasks/translateCard.js';
import getContent from '../../tgcloud/endpoints/getContent.js';
import avatar from '../../tgcloud/endpoints/getAvatar.js';

const ctx = (id = 42) => ({
  initData: {
    user: { id, first_name: 'User', allows_write_to_pm: true },
    auth_date: Math.floor(Date.now() / 1000),
  },
});
const input = {
  kind: 'suggestion',
  title: 'Better TON',
  what_we_want: 'What',
  why_it_matters: 'Why',
  how_to_achieve: 'How',
  tags: ['telegram'],
};
beforeEach(async () => {
  reset(schema);
  await setup({ config: { admin_ids: [99], notification_mode: 'external' } });
});
test('identity and admin authorization come only from verified context', async () => {
  await assert.rejects(create({ ...input, user_id: 99 }, {}), /unauthorized/);
  const result = await create({ ...input, user_id: 99 }, ctx());
  assert.equal(result.suggestion.author_id, 42);
  await assert.rejects(
    remove(
      { kind: 'suggestion', id: result.suggestion.id, user_id: 99 },
      ctx(),
    ),
    /forbidden/,
  );
  assert.equal((await init({}, ctx(99))).is_admin, true);
});
test('repeated authentication only writes changed user data', async () => {
  const context = ctx();
  await init({}, context);
  const changes = () => sqlite.prepare('SELECT total_changes() AS n').get().n;
  const before = changes();
  await init({}, context);
  assert.equal(changes(), before);
  context.initData.user.first_name = 'Updated';
  await init({}, context);
  assert.equal(
    (await db.get('SELECT first_name FROM devs WHERE id=42')).first_name,
    'Updated',
  );
});
test('test SDK rejects Telegram methods that are not implemented', async () => {
  await assert.rejects(
    api.unimplementedMethod({}),
    /Unsupported Telegram API method/,
  );
});
test('publication atomically creates subscription and durable notification; failed effects roll it back', async () => {
  sqlite.exec(
    "CREATE TRIGGER fail_delivery BEFORE INSERT ON notification_deliveries BEGIN SELECT RAISE(ABORT,'injected failure'); END",
  );
  await assert.rejects(create(input, ctx()), /injected failure/);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM suggestions')).n, 0);
  assert.equal(
    (await db.get('SELECT COUNT(*) AS n FROM suggestion_subscriptions')).n,
    0,
  );
  sqlite.exec('DROP TRIGGER fail_delivery');
  const { suggestion } = await create(input, ctx());
  assert.equal(suggestion.subscribed, true);
  assert.equal(
    (await db.get('SELECT COUNT(*) AS n FROM notification_deliveries')).n,
    1,
  );
  await assert.rejects(create(input, ctx()), /too many requests/);
});
test('concurrent submissions cannot bypass cooldown', async () => {
  const results = await Promise.allSettled([
    create(input, ctx()),
    create(input, ctx()),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM suggestions')).n, 1);
});
test('authors can delete their own comments but other users cannot', async () => {
  const { suggestion } = await create(input, ctx());
  const { comment: first } = await comment(
    { kind: 'suggestion', id: suggestion.id, body: 'first' },
    ctx(44),
  );
  await assert.rejects(
    removeComment({ id: first.id, admin: true, author_id: 44 }, ctx(42)),
    /not found/,
  );
  await removeComment({ id: first.id }, ctx(44));
  assert.equal((await list({}, ctx())).items[0].comment_count, 0);
  await assert.rejects(removeComment({ id: first.id }, ctx(44)), /not found/);
});
test('replies cannot target another content item or a deleted comment', async () => {
  const a = (await create(input, ctx())).suggestion;
  const b = (
    await create({ ...input, kind: 'issue', problem: 'Problem' }, ctx(43))
  ).issue;
  const first = (
    await comment({ kind: 'suggestion', id: a.id, body: 'first' }, ctx(44))
  ).comment;
  await assert.rejects(
    comment(
      {
        kind: 'issue',
        id: b.id,
        body: 'invalid',
        reply_to_comment_id: first.id,
      },
      ctx(45),
    ),
    /not found/,
  );
  const reply = (
    await comment(
      {
        kind: 'suggestion',
        id: a.id,
        body: 'reply',
        reply_to_comment_id: first.id,
      },
      ctx(45),
    )
  ).comment;
  assert.equal(reply.reply_to.id, first.id);
  await removeComment({ id: first.id }, ctx(99));
  await assert.rejects(
    comment(
      {
        kind: 'suggestion',
        id: a.id,
        body: 'invalid',
        reply_to_comment_id: first.id,
      },
      ctx(46),
    ),
    /not found/,
  );
});
test('votes, ownership filters and keyset pagination keep deterministic order', async () => {
  const a = (await create(input, ctx(42))).suggestion;
  const b = (
    await create({ ...input, kind: 'issue', problem: 'Problem' }, ctx(43))
  ).issue;
  const c = (await create({ ...input, title: 'Latest' }, ctx(44))).suggestion;
  await vote({ kind: 'suggestion', id: a.id, value: 1 }, ctx(43));
  await vote({ kind: 'suggestion', id: c.id, value: 1 }, ctx(43));
  const first = await list({ kind: 'all', limit: 1 }, ctx());
  assert.equal(first.items[0].id, c.id);
  const second = await list(
    { kind: 'all', limit: 1, cursor: first.next_cursor },
    ctx(),
  );
  assert.equal(second.items[0].id, a.id);
  const third = await list(
    { kind: 'all', limit: 1, cursor: second.next_cursor },
    ctx(),
  );
  assert.equal(third.items[0].id, b.id);
  assert.equal(third.next_cursor, undefined);
  await assert.rejects(
    list({ kind: 'all', mine: true, cursor: first.next_cursor }, ctx()),
    /invalid cursor/,
  );
  assert.equal(
    (await list({ kind: 'all', mine: true, user_id: 43 }, ctx())).items[0].id,
    a.id,
  );
});
test('admin deletion and unsubscribe cancel queued deliveries in the same statement', async () => {
  const a = (await create(input, ctx())).suggestion;
  await subscribe({ kind: 'suggestion', id: a.id, subscribed: true }, ctx(43));
  await comment({ kind: 'suggestion', id: a.id, body: 'Comment' }, ctx(44));
  await subscribe({ kind: 'suggestion', id: a.id, subscribed: false }, ctx(43));
  assert.equal(
    (
      await db.get(
        'SELECT status FROM notification_deliveries WHERE recipient_dev_id=43',
      )
    ).status,
    'cancelled',
  );
  await remove({ kind: 'suggestion', id: a.id }, ctx(99));
  assert.equal(
    (
      await db.get(
        "SELECT COUNT(*) AS n FROM notification_deliveries WHERE status='pending'",
      )
    ).n,
    0,
  );
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM admin_actions')).n, 1);
});
test('avatars are restricted to self or participants and returned without a bot token', async () => {
  const result = await avatar({}, ctx());
  assert.equal(result.base64, '/9j/2Q==');
  const a = (await create(input, ctx())).suggestion;
  await assert.rejects(
    avatar({ kind: 'suggestion', content_id: a.id, user_id: 98 }, ctx(43)),
    /not found/,
  );
  assert.equal(
    (
      await avatar(
        { kind: 'suggestion', content_id: a.id, user_id: 42 },
        ctx(43),
      )
    ).content_type,
    'image/jpeg',
  );
});

test('Russian search remains case-insensitive with SQLite', async () => {
  await create({ ...input, title: 'КОШЕЛЬКИ' }, ctx());
  assert.equal((await list({ kind: 'all', q: 'кошельки' }, ctx())).total, 1);
  await assert.rejects(
    list({ kind: 'all', cursor: 'null' }, ctx()),
    /invalid cursor/,
  );
});

test('cached ranking keeps votes and subscriptions private and reflects writes', async () => {
  const { suggestion } = await create(input, ctx());
  const target = { kind: 'suggestion', id: suggestion.id };
  await vote({ ...target, value: 1 }, ctx());
  const own = await list({}, ctx());
  assert.equal(own.items[0].user_vote, 1);
  assert.equal(own.items[0].subscribed, true);
  const ranking = await cache.get('feed:rating:v1');
  assert.deepEqual(Object.keys(ranking.items[0]).sort(), [
    'downvotes',
    'id',
    'score',
    'upvotes',
  ]);
  const other = await list({}, ctx(43));
  assert.equal(other.items[0].user_vote, 0);
  assert.equal(other.items[0].subscribed, false);
  await subscribe({ ...target, subscribed: true }, ctx(43));
  await comment({ ...target, body: 'Hello' }, ctx(43));
  const updated = await list({}, ctx(43));
  assert.equal(updated.items[0].subscribed, true);
  assert.equal(updated.items[0].comment_count, 1);
  await vote({ ...target, value: -1 }, ctx(43));
  assert.equal((await list({}, ctx())).items[0].score, 0);
  await remove(target, ctx(99));
  assert.equal((await list({}, ctx())).total, 0);
});
test('avatar hits still require a visible participant', async () => {
  let downloads = 0;
  overrideAPI({
    getFileContent: async () => {
      downloads++;
      return new Uint8Array([1, 2, 3]);
    },
  });
  const { suggestion } = await create(input, ctx());
  const target = { kind: 'suggestion', content_id: suggestion.id, user_id: 42 };
  await avatar(target, ctx(43));
  await avatar(target, ctx(44));
  assert.equal(downloads, 1);
  await remove({ kind: 'suggestion', id: suggestion.id }, ctx(99));
  await assert.rejects(avatar(target, ctx(44)), /not found/);
});

test('comment retry reconciles a lost response and batch avatars exclude nonparticipants', async () => {
  const { suggestion } = await create(input, ctx());
  const target = { kind: 'suggestion', id: suggestion.id, body: 'Hello' };
  const first = await comment(target, ctx(43));
  const retry = await comment({ ...target, retry_after_id: 0 }, ctx(43));
  assert.equal(first.comment.id, retry.comment.id);
  assert.equal(
    (await db.get('SELECT count(*) AS n FROM suggestion_comments')).n,
    1,
  );
  const { photos } = await avatar(
    { kind: 'suggestion', content_id: suggestion.id, user_ids: [42, 43, 44] },
    ctx(45),
  );
  assert.deepEqual(Object.keys(photos).sort(), ['u42', 'u43']);
});

test('a card is translated once and both versions remain searchable', async () => {
  const { suggestion } = await create(input, ctx());
  let calls = 0;
  overrideAPI({
    fetch: async (_url, options) => {
      calls++;
      const source = JSON.parse(JSON.parse(options.body).messages[1].content);
      assert.deepEqual(Object.keys(source).sort(), [
        'how_to_achieve',
        'title',
        'what_we_want',
        'why_it_matters',
      ]);
      const content = JSON.stringify({
        en: source,
        ru: { ...source, title: 'Предложение', why_it_matters: 'Причина' },
      });
      return {
        ok: true,
        json: async () => ({
          choices: [{ finish_reason: 'stop', message: { content } }],
        }),
      };
    },
  });
  await Promise.all([
    translateCard({ id: suggestion.id }),
    translateCard({ id: suggestion.id }),
  ]);
  await translateCard({ id: suggestion.id });
  const page = await list({ q: 'ПРИЧИНА' }, ctx());
  assert.equal(page.total, 1);
  assert.equal(page.items[0].translations.ru.title, 'Предложение');
  assert.equal(page.items[0].title, input.title);
  assert.equal(
    (await list({}, ctx())).items[0].translations.en.title,
    input.title,
  );
  assert.equal(calls, 1);
});

test('startup drops unavailable card links and preserves valid targets', async () => {
  const { suggestion } = await create(input, ctx());
  const launch = async (start_param) => {
    const context = ctx();
    context.initData.start_param = start_param;
    return (await init({}, context)).start_param;
  };
  const link = 'suggestion_' + suggestion.id;
  assert.equal(await launch(''), '');
  assert.equal(await launch(link), link);
  assert.equal(await launch('issue_' + suggestion.id), '');
  await remove({ kind: 'suggestion', id: suggestion.id }, ctx(99));
  assert.equal(await launch(link), '');
});

test('comments expose only Telegram userpic URLs from verified authors', async () => {
  const { suggestion } = await create(input, ctx());
  const target = { kind: 'suggestion', id: suggestion.id };
  const author = ctx(43);
  const photo = 'https://t.me/i/userpic/320/Ab_123-x.svg';
  author.initData.user.photo_url = photo;
  const result = await comment({ ...target, body: 'hello' }, author);
  assert.equal(result.comment.author_photo_url, photo);
  const read = async () => (await getContent(target, ctx())).comments[0];
  assert.equal((await read()).author_photo_url, photo);
  for (const url of [photo + '?token=secret', 'https://example.org/photo']) {
    author.initData.user.photo_url = url;
    await init({}, author);
    assert.equal((await read()).author_photo_url, undefined);
  }
});

test('only the author can edit during the original hour, retaining interactions', async () => {
  const { suggestion } = await create(input, ctx());
  const { id } = suggestion;
  const change = { ...input, id, title: 'Revised title', tags: ['web3'] };
  await assert.rejects(edit(change, ctx(99)), /editing unavailable/);
  await vote({ kind: input.kind, id, value: 1 }, ctx(43));
  await comment({ kind: input.kind, id, body: 'hello' }, ctx(43));
  sqlite.exec(
    "UPDATE suggestions SET translations='{}',translation_search='old',translation_attempts=4",
  );
  queued.length = 0;
  const { suggestion: saved } = await edit(change, ctx());
  assert.equal(saved.id, id);
  assert.equal(saved.edited, true);
  assert.equal(saved.created_at, suggestion.created_at);
  assert.equal(saved.title, change.title);
  assert.deepEqual(saved.tags, change.tags);
  assert.equal(saved.comment_count, 1);
  assert.equal(saved.upvotes, 1);
  assert.equal(saved.translations, undefined);
  assert.deepEqual(
    queued.map((task) => task.name),
    ['translateCard'],
  );
  assert.equal((await list({ q: 'Revised' }, ctx())).total, 1);
  assert.equal((await list({ q: 'old' }, ctx())).total, 0);
  sqlite.exec('UPDATE suggestions SET created_at=unixepoch()*1000-3600000');
  await assert.rejects(
    edit({ ...change, created_at: Date.now() }, ctx()),
    /editing unavailable/,
  );
});

test('issue edits keep the original kind and cannot restore deleted content', async () => {
  const issue = {
    kind: 'issue',
    title: 'Bug',
    problem: 'Broken',
    why_it_matters: 'Why',
    tags: ['telegram'],
  };
  const {
    issue: { id },
  } = await create(issue, ctx());
  await assert.rejects(edit({ ...input, id }, ctx()), /editing unavailable/);
  const change = { ...issue, id, problem: 'Updated' };
  assert.equal((await edit(change, ctx())).issue.problem, 'Updated');
  await remove({ kind: 'issue', id }, ctx(99));
  await assert.rejects(edit(change, ctx()), /editing unavailable/);
});

test('blocking a verified account applies to existing sessions and survives username changes', async () => {
  const session = ctx(43);
  await init({}, session);
  const { suggestion } = await create(input, ctx());
  await db.run("INSERT INTO settings(key,value) VALUES('blocked_ids','[43]')");
  session.initData.user.username = 'renamed';
  const target = { kind: input.kind, id: suggestion.id };
  await assert.rejects(init({}, session), /forbidden/);
  await assert.rejects(list({}, session), /forbidden/);
  await assert.rejects(
    comment({ ...target, body: 'test' }, session),
    /forbidden/,
  );
  await assert.rejects(create({ ...input, user_id: 42 }, session), /forbidden/);
  await assert.rejects(
    create({ ...input, kind: 'issue', problem: 'test' }, session),
    /forbidden/,
  );
  assert.equal((await list({}, ctx())).total, 1);
});
