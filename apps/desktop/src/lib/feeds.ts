/** Types and pure helpers for the Feeds page (the API is the feeds plugin: /api/plugins/feeds). */

export interface FeedInfo {
  error: string
  error_count: number
  group_name: string
  id: number
  item_count: number
  last_checked: null | number
  last_ok: null | number
  pending: number
  site_url: string
  title: string
  unread: number
  url: string
}

export interface FeedItem {
  author: string
  /** Only on a single-item read. */
  content?: string
  feed_id: number
  feed_title: string
  group_name: string
  id: number
  published: number
  read: boolean
  /** 0..1 closeness to the user's interests; only when the list was ranked by them. */
  relevance?: number
  summary: string
  title: string
  url: string
}

/** What the list shows: everything, one group, or one feed. */
export type FeedScope = { group: string; kind: 'group' } | { id: number; kind: 'feed' } | { kind: 'all' }

/** The user's interests (one topic per line) and whether ranking by them can work right now. */
export interface FeedInterests {
  /** Text set and the local embedding model installed. */
  active: boolean
  model_installed: boolean
  text: string
}

export type FeedSort = 'newest' | 'relevance'

export const ALL_FEEDS: FeedScope = { kind: 'all' }

export const feedLabel = (feed: Pick<FeedInfo, 'title' | 'url'>) => feed.title || feed.url

export interface FeedGroup {
  feeds: FeedInfo[]
  /** '' = feeds without a group. */
  name: string
  unread: number
}

/** Feeds by group (named groups A→Z, the ungrouped last), each group's feeds A→Z. */
export function groupFeeds(feeds: readonly FeedInfo[]): FeedGroup[] {
  const byName = new Map<string, FeedInfo[]>()

  for (const feed of feeds) {
    byName.set(feed.group_name, [...(byName.get(feed.group_name) ?? []), feed])
  }

  return [...byName.entries()]
    .map(([name, list]) => ({
      feeds: [...list].sort((a, b) => feedLabel(a).localeCompare(feedLabel(b), undefined, { sensitivity: 'base' })),
      name,
      unread: list.reduce((sum, feed) => sum + feed.unread, 0)
    }))
    .sort((a, b) =>
      a.name === '' ? 1 : b.name === '' ? -1 : a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    )
}

/** Query string for `/items` for a scope (ids and names are encoded). */
export function itemsQuery(scope: FeedScope, unreadOnly: boolean, extra: Record<string, number | string> = {}): string {
  const params = new URLSearchParams()

  if (unreadOnly) {
    params.set('unread', 'true')
  }

  if (scope.kind === 'feed') {
    params.set('feed', String(scope.id))
  } else if (scope.kind === 'group') {
    params.set('group', scope.group)
  }

  for (const [key, value] of Object.entries(extra)) {
    params.set(key, String(value))
  }

  return params.toString()
}

/** Items whose title, feed or summary contain every word of `query` (case-insensitive). */
export function filterItems(items: readonly FeedItem[], query: string): FeedItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)

  if (!words.length) {
    return [...items]
  }

  return items.filter(item => {
    const hay = `${item.title} ${item.feed_title} ${item.summary} ${item.author}`.toLowerCase()

    return words.every(word => hay.includes(word))
  })
}

/** Markdown for saving an item as a note: a heading (the file name comes from it), the link, the text. */
export function itemMarkdown(item: FeedItem): string {
  const meta = [item.feed_title, item.author, new Date(item.published * 1000).toISOString().slice(0, 10)].filter(
    Boolean
  )

  const body = (item.content || item.summary || '').trim()

  return [`# ${item.title}`, '', meta.join(' · '), item.url ? `\n${item.url}` : '', body ? `\n${body}` : '']
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .concat('\n')
}

/** The total unread count of the feeds in a scope. */
export function unreadIn(feeds: readonly FeedInfo[], scope: FeedScope): number {
  return feeds
    .filter(
      feed => scope.kind === 'all' || (scope.kind === 'feed' ? feed.id === scope.id : feed.group_name === scope.group)
    )
    .reduce((sum, feed) => sum + feed.unread, 0)
}
