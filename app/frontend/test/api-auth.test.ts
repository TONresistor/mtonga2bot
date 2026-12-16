import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import {
  createDetailCache,
  createFeedCache,
  createSuggestionComment,
  fetchAvatar,
  listContent,
  localizedCard,
  type BoardContent,
  preloadFeed,
  takePreloadedFeed,
} from '../src/api/index.js'
import {
  call,
  contentErrorCode,
  ServerlessRequestError,
} from '../src/api/serverless.js'
import type { ServerlessError } from '../src/api/serverless.js'

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window')
})
function install(
  handler: (
    name: string,
    input: Record<string, unknown>,
    callback: (error: ServerlessError | null, result?: unknown) => void,
  ) => void,
) {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { Telegram: { WebApp: { Serverless: { call: handler } } } },
  })
}
test('mixed feed passes business filters without client identity', async () => {
  install((name, input, done) => {
    assert.equal(name, 'listContent')
    assert.deepEqual(input, {
      kind: 'all',
      mine: false,
      sort: 'rating',
      limit: 20,
      q: 'wallet',
      cursor: 'page-two',
    })
    done(null, { items: [], total: 0, totals: { suggestions: 5, issues: 2 } })
  })
  assert.deepEqual(
    (await listContent('all', 'rating', 'wallet', 20, 'page-two')).totals,
    { suggestions: 5, issues: 2 },
  )
})
test('ownership filters use verified server identity instead of a supplied user ID', async () => {
  const inputs: Record<string, unknown>[] = []
  install((_name, input, done) => {
    inputs.push(input)
    done(null, { items: [], suggestions: [], issues: [], total: 0 })
  })
  await listContent('mine', 'newest', 'wallet')
  assert.deepEqual(inputs, [
    { kind: 'all', mine: true, sort: 'newest', limit: 20, q: 'wallet' },
  ])
  for (const input of inputs) {
    assert.equal('init_data' in input, false)
    assert.equal('user_id' in input, false)
  }
})
test('generic feed uses the selected suggestion or issue kind', async () => {
  const inputs: Record<string, unknown>[] = []
  install((_name, input, done) => {
    inputs.push(input)
    done(null, { suggestions: [], issues: [] })
  })
  await listContent('suggestion', 'rating', 'better TON')
  await listContent('issue', 'rating', 'wallet')
  assert.deepEqual(
    inputs.map((input) => input.kind),
    ['suggestion', 'issue'],
  )
})
test('avatar bytes travel as JSON without an API token or public file URL', async () => {
  install((name, input, done) => {
    assert.equal(name, 'getAvatar')
    assert.deepEqual(input, {})
    done(null, { base64: 'AQID', content_type: 'image/jpeg' })
  })
  const result = await fetchAvatar()
  assert.equal(result.type, 'image/jpeg')
  assert.deepEqual(
    new Uint8Array(await result.arrayBuffer()),
    new Uint8Array([1, 2, 3]),
  )
})
test('avatar requests share a pending download, cache success and retry failures', async () => {
  let calls = 0
  install((_name, _input, done) => {
    calls++
    if (calls === 1) done({ type: 'error', message: 'temporary failure' })
    else done(null, { base64: 'AQID', content_type: 'image/jpeg' })
  })
  const path = 'issue:7:42'
  await assert.rejects(fetchAvatar(path), /temporary failure/)
  const [first, second] = await Promise.all([
    fetchAvatar(path),
    fetchAvatar(path),
  ])
  assert.equal(first, second)
  assert.equal(await fetchAvatar(path), first)
  assert.equal(calls, 2)
})
test('comment replies retain their parent id', async () => {
  install((name, input, done) => {
    assert.equal(name, 'createComment')
    assert.deepEqual(input, {
      kind: 'suggestion',
      id: 7,
      body: 'A reply',
      reply_to_comment_id: 12,
    })
    done(null, { comment: { id: 13 } })
  })
  await createSuggestionComment(7, 'A reply', 12)
})
test('aborted feed calls ignore late SDK replies', async () => {
  let callback:
    | ((error: ServerlessError | null, result?: unknown) => void)
    | undefined
  install((_name, _input, done) => {
    callback = done
  })
  const abort = new AbortController()
  const promise = call('listContent', {}, abort.signal)
  abort.abort()
  await assert.rejects(promise, { name: 'AbortError' })
  callback?.(null, { items: [] })
})
test('Serverless timeout rejects once and ignores a late SDK reply', async () => {
  const originalSetTimeout = globalThis.setTimeout
  const originalClearTimeout = globalThis.clearTimeout
  let expire: (() => void) | undefined
  globalThis.setTimeout = ((callback: TimerHandler) => {
    expire = callback as () => void
    return 1
  }) as typeof setTimeout
  globalThis.clearTimeout = (() => {}) as typeof clearTimeout
  try {
    let callback:
      | ((error: ServerlessError | null, result?: unknown) => void)
      | undefined
    install((_name, _input, done) => {
      callback = done
    })
    const request = call('listContent')
    expire?.()
    await assert.rejects(request, /timed out/i)
    callback?.(null, { items: [] })
  } finally {
    globalThis.setTimeout = originalSetTimeout
    globalThis.clearTimeout = originalClearTimeout
  }
})
test('missing SDK and endpoint errors fail explicitly', async () => {
  await assert.rejects(call('init'), /Serverless is unavailable/)
  install((_name, _input, done) =>
    done({ message: 'too many requests', type: 'ENDPOINT_ERROR' }),
  )
  await assert.rejects(call('createContent'), /too many requests/)
})

test('the launch feed is fetched once and only reused on the first visit', async () => {
  let calls = 0
  install((name, input, done) => {
    calls++
    assert.equal(name, 'listContent')
    assert.deepEqual(input, {
      kind: 'all',
      mine: false,
      sort: 'rating',
      limit: 20,
    })
    done(null, { items: [], total: 0, totals: { suggestions: 0, issues: 0 } })
  })
  preloadFeed()
  assert.equal((await takePreloadedFeed())?.total, 0)
  assert.equal(takePreloadedFeed(), undefined)
  assert.equal(calls, 1)
})

test('reopening a card shares the read and immediately returns its comments and votes', async () => {
  let calls = 0
  install((name, input, done) => {
    calls++
    assert.equal(name, 'getContent')
    done(null, { issue: { id: input.id, upvotes: 2 }, comments: [{ id: 7 }] })
  })
  const get = createDetailCache()
  const card = get('issue', 1)
  const first = card.load()
  assert.equal(get('issue', 1).load(), first)
  await first
  card.update(({ content, comments }) => ({
    content: { ...content, upvotes: 3 },
    comments,
  }))
  for (let i = 0; i < 4; i++) {
    const reopened = get('issue', 1)
    assert.equal(reopened.getSnapshot().data?.content.upvotes, 3)
    assert.equal(reopened.getSnapshot().data?.comments[0].id, 7)
    await reopened.load()
  }
  assert.equal(calls, 1)
  assert.equal(get('suggestion', 1).getSnapshot().data, null)
  assert.equal(createDetailCache()('issue', 1).getSnapshot().data, null)
  card.clear()
  assert.equal(card.getSnapshot().data, null)
})

test('stale reads keep the card visible and cannot undo a newer change or deletion', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1 })
  let finish:
    | ((error: ServerlessError | null, result?: unknown) => void)
    | undefined
  install((_name, _input, done) => {
    finish = done
  })
  const card = createDetailCache()('issue', 1)
  const response = { issue: { id: 1, upvotes: 1 }, comments: [] }
  const first = card.load()
  finish?.(null, response)
  await first
  t.mock.timers.tick(16000)
  const refresh = card.load()
  assert.equal(card.getSnapshot().data?.content.upvotes, 1)
  card.update(({ content, comments }) => ({
    content: { ...content, upvotes: 2 },
    comments,
  }))
  finish?.(null, response)
  await refresh
  assert.equal(card.getSnapshot().data?.content.upvotes, 2)
  const late = card.load()
  card.clear()
  finish?.(null, response)
  await late
  assert.equal(card.getSnapshot().data, null)
})

test('tabs restore their scroll and share card changes without another read', async () => {
  let calls = 0
  install((_name, _input, done) => {
    calls++
    done(null, {
      items: [{ id: 7, score: 1 }],
      total: 1,
      totals: { issues: 1, suggestions: 0 },
    })
  })
  const feeds = createFeedCache(42)
  const all = feeds.get('all', 'rating', '')
  await all.load()
  all.scroll = 300
  const mine = feeds.get('mine', 'rating', '')
  await mine.load()
  feeds.update(7, (item) => ({ ...item, score: 2 }))
  await feeds.get('all', 'rating', '').load()
  assert.equal(calls, 2)
  assert.equal(all.scroll, 300)
  assert.equal(mine.getSnapshot().page?.items[0].score, 2)
  feeds.invalidate()
  assert.equal(all.getSnapshot().page, undefined)
})
test('avatars from the same discussion share a batch', async () => {
  let calls = 0
  install((_name, input, done) => {
    calls++
    assert.deepEqual(input.user_ids, [10, 11])
    const photo = { base64: 'AQID', content_type: 'image/jpeg' }
    done(null, { photos: { u10: photo, u11: photo } })
  })
  await Promise.all([fetchAvatar('issue:12:10'), fetchAvatar('issue:12:11')])
  assert.equal(calls, 1)
})

test('Russian cards use Russian and all other locales use English without changing the original', () => {
  const item = {
    kind: 'issue',
    title: 'Original',
    problem: 'Problème',
    translations: {
      en: { title: 'Title', problem: 'Problem' },
      ru: { title: 'Заголовок', problem: 'Проблема' },
    },
  } as BoardContent
  assert.equal(localizedCard(item, 'ru').title, 'Заголовок')
  for (const lang of ['en', 'zh', 'fr'])
    assert.equal(localizedCard(item, lang).title, 'Title')
  assert.equal(item.title, 'Original')
})

test('refresh rebuilds each loaded page using the new ranking and cursor', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1 })
  const feed = createFeedCache(42).get('issue', 'rating', '')
  const cursors: unknown[] = []
  const pages = [
    { ids: [1, 2], cursor: 'old' },
    { ids: [3, 4], cursor: 'obsolete' },
    { ids: [5, 1], cursor: 'new' },
    { ids: [2, 3], cursor: 'last' },
    { ids: [4] },
  ]
  install((_name, input, done) => {
    cursors.push(input.cursor)
    const page = pages.shift()!
    done(null, {
      issues: page.ids.map((id) => ({ id })),
      total: 5,
      totals: { issues: 5, suggestions: 0 },
      next_cursor: page.cursor,
    })
  })
  await feed.load()
  await feed.load(true)
  t.mock.timers.tick(31_000)
  await feed.load()
  assert.deepEqual(
    feed.getSnapshot().page?.items.map((item) => item.id),
    [5, 1, 2, 3],
  )
  await feed.load(true)
  assert.deepEqual(cursors, [undefined, 'old', undefined, 'new', 'last'])
  assert.deepEqual(
    feed.getSnapshot().page?.items.map((item) => item.id),
    [5, 1, 2, 3, 4],
  )
  assert.equal(feed.getSnapshot().page?.next_cursor, undefined)
})

test('a failed comment survives refresh until its confirmed copy is returned', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1 })
  const card = createDetailCache()('issue', 7)
  const draft = {
    id: -1,
    author_id: 42,
    author_name: 'Alex',
    suggestion_id: 7,
    body: 'Hello',
    created_at: '2026-01-01T00:00:00Z',
  }
  let confirmed = false
  install((_name, _input, done) =>
    done(null, {
      issue: { id: 7 },
      comments: [{ ...draft, id: 8, author_id: confirmed ? 42 : 55 }],
    }),
  )
  await card.load()
  card.update((current) => current, {
    failedComment: { comment: draft, after: 7 },
  })
  await card.load()
  assert.equal(card.getSnapshot().failedComment?.comment.body, 'Hello')
  confirmed = true
  t.mock.timers.tick(16_000)
  await card.load()
  assert.equal(card.getSnapshot().failedComment, undefined)
  assert.equal(card.getSnapshot().data?.comments.length, 1)
})

test('structured errors invalidate stale data independently of the message language', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1 })
  const card = createDetailCache()('suggestion', 7)
  install((_name, _input, done) =>
    done(null, { suggestion: { id: 7 }, comments: [] }),
  )
  await card.load()
  t.mock.timers.tick(16_000)
  install((_name, _input, done) =>
    done({
      type: 'ENDPOINT_ERROR',
      message: 'Introuvable',
      parameters: { code: 'NOT_FOUND' },
    }),
  )
  await card.load()
  const { data, error } = card.getSnapshot()
  assert.equal(data, null)
  assert.ok(error instanceof ServerlessRequestError)
  assert.equal(error.type, 'ENDPOINT_ERROR')
  assert.equal(contentErrorCode(error), 'NOT_FOUND')
  assert.equal(contentErrorCode(new Error('not found')), 'NOT_FOUND')
})
