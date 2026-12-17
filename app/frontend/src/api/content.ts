import { call } from './serverless'
import type {
  BoardContent,
  ContentFilter,
  ContentKind,
  ContentPage,
  Issue,
  IssuePage,
  Suggestion,
  SuggestionComment,
  SuggestionPage,
  SuggestionSort,
  SuggestionTag,
} from './types'

export function localizedCard(
  item: BoardContent,
  language: string,
): BoardContent {
  const translation = item.translations?.[language === 'ru' ? 'ru' : 'en']
  if (!translation) return item
  const title = translation.title
  const why_it_matters = translation.why_it_matters ?? item.why_it_matters
  if (item.kind === 'issue') {
    return {
      ...item,
      title,
      why_it_matters,
      problem: translation.problem ?? item.problem,
    }
  }
  return {
    ...item,
    title,
    why_it_matters,
    what_we_want: translation.what_we_want ?? item.what_we_want,
    how_to_achieve: translation.how_to_achieve ?? item.how_to_achieve,
  }
}

export const PAGE_SIZE = 20

export async function listContent(
  kind: ContentFilter,
  sort: SuggestionSort,
  query = '',
  limit: number = PAGE_SIZE,
  cursor = '',
  signal?: AbortSignal,
): Promise<ContentPage> {
  const params = {
    sort,
    limit,
    ...(query && { q: query }),
    ...(cursor && { cursor }),
  }
  if (kind === 'all' || kind === 'mine') {
    return call(
      'listContent',
      { kind: 'all', mine: kind === 'mine', ...params },
      signal,
    )
  }
  if (kind === 'issue') {
    const page = await call<IssuePage>(
      'listContent',
      { kind, ...params },
      signal,
    )
    return { ...page, items: page.issues }
  }
  const page = await call<SuggestionPage>(
    'listContent',
    { kind, ...params },
    signal,
  )
  return { ...page, items: page.suggestions }
}

export async function getContent(kind: ContentKind, id: number) {
  const result = await call<
    ({ issue: Issue } | { suggestion: Suggestion }) & {
      comments: SuggestionComment[]
    }
  >('getContent', { kind, id })
  return {
    content: 'issue' in result ? result.issue : result.suggestion,
    comments: result.comments,
  }
}

export function saveSuggestion(input: {
  id?: number
  title: string
  what_we_want: string
  why_it_matters: string
  how_to_achieve: string
  tags: SuggestionTag[]
}): Promise<{ suggestion: Suggestion }> {
  return call(input.id ? 'editContent' : 'createContent', {
    kind: 'suggestion',
    ...input,
  })
}

export function saveIssue(input: {
  id?: number
  title: string
  problem: string
  why_it_matters: string
  tags: SuggestionTag[]
}): Promise<{ issue: Issue }> {
  return call(input.id ? 'editContent' : 'createContent', {
    kind: 'issue',
    ...input,
  })
}

export function voteSuggestion(
  id: number,
  value: -1 | 0 | 1,
): Promise<{ suggestion: Suggestion }> {
  return call('voteContent', { kind: 'suggestion', id, value })
}

export function voteIssue(
  id: number,
  value: -1 | 0 | 1,
): Promise<{ issue: Issue }> {
  return call('voteContent', { kind: 'issue', id, value })
}

export function setSuggestionSubscription(
  id: number,
  subscribed: boolean,
): Promise<{ suggestion: Suggestion }> {
  return call('subscribeContent', { kind: 'suggestion', id, subscribed })
}

export function setIssueSubscription(
  id: number,
  subscribed: boolean,
): Promise<{ issue: Issue }> {
  return call('subscribeContent', { kind: 'issue', id, subscribed })
}

export function createSuggestionComment(
  id: number,
  body: string,
  replyToCommentID?: number,
  retryAfterID?: number,
): Promise<{ comment: SuggestionComment }> {
  return call('createComment', {
    kind: 'suggestion',
    id,
    body,
    reply_to_comment_id: replyToCommentID,
    ...(retryAfterID === undefined ? {} : { retry_after_id: retryAfterID }),
  })
}

export function createIssueComment(
  id: number,
  body: string,
  replyToCommentID?: number,
  retryAfterID?: number,
): Promise<{ comment: SuggestionComment }> {
  return call('createComment', {
    kind: 'issue',
    id,
    body,
    reply_to_comment_id: replyToCommentID,
    ...(retryAfterID === undefined ? {} : { retry_after_id: retryAfterID }),
  })
}

export function deleteComment(
  id: number,
): Promise<{ ok: true; suggestion_id: number }> {
  return call('deleteComment', { id })
}
