import { atom } from 'nanostores'

import {
  ALL_FEEDS,
  type FeedInfo,
  type FeedInterests,
  type FeedItem,
  type FeedScope,
  type FeedSort,
  itemsQuery
} from '@/lib/feeds'

/**
 * The Feeds page's state. Backed by the feeds plugin API on the primary backend, scoped to a profile
 * (direction) with `?profile=`, so no per-profile backend has to be started to read a list.
 *
 * Same rule as the direction board: a failed refresh never blanks a list that is already on screen;
 * the failure is reported in `error` next to the intact list.
 */

const BASE = '/api/plugins/feeds'
const ITEM_LIMIT = 150
const OPEN_TIMEOUT_MS = 45_000

export interface FeedsState {
  error: null | string
  feeds: FeedInfo[]
  interests: FeedInterests
  items: FeedItem[]
  profile: string
  /** True while a feed fetch ("Refresh") is running. */
  scanning: boolean
  status: 'error' | 'idle' | 'loading' | 'ready'
}

const NO_INTERESTS: FeedInterests = { active: false, model_installed: false, text: '' }

const EMPTY: FeedsState = {
  error: null,
  feeds: [],
  interests: NO_INTERESTS,
  items: [],
  profile: '',
  scanning: false,
  status: 'idle'
}

export const $feeds = atom<FeedsState>(EMPTY)
export const $feedScope = atom<FeedScope>(ALL_FEEDS)

const UNREAD_KEY = 'hermes:feeds:unread-only'

function readUnreadOnly(): boolean {
  try {
    return window.localStorage.getItem(UNREAD_KEY) !== '0'
  } catch {
    return true
  }
}

export const $feedUnreadOnly = atom(readUnreadOnly())

const SORT_KEY = 'hermes:feeds:sort'

/** 'relevance' = best matches for the user's interests first (needs interests + the local model). */
export const $feedSort = atom<FeedSort>(
  (() => {
    try {
      return window.localStorage.getItem(SORT_KEY) === 'relevance' ? 'relevance' : 'newest'
    } catch {
      return 'newest'
    }
  })()
)

export function setFeedSort(value: FeedSort) {
  $feedSort.set(value)

  try {
    window.localStorage.setItem(SORT_KEY, value)
  } catch {
    // Best effort.
  }
}

export function setFeedUnreadOnly(value: boolean) {
  $feedUnreadOnly.set(value)

  try {
    window.localStorage.setItem(UNREAD_KEY, value ? '1' : '0')
  } catch {
    // Best effort.
  }
}

const withProfile = (path: string, profile: string) =>
  `${BASE}${path}${path.includes('?') ? '&' : '?'}profile=${encodeURIComponent(profile)}`

const call = <T>(profile: string, path: string, method = 'GET', body?: unknown, timeoutMs?: number) =>
  window.hermesDesktop.api<T>({ body, method, path: withProfile(path, profile), ...(timeoutMs ? { timeoutMs } : {}) })

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

let loadToken = 0

/** (Re)load the feed list and the items of the current scope. */
export async function loadFeeds(profile: string) {
  const token = ++loadToken
  const previous = $feeds.get()
  const sameProfile = previous.profile === profile
  const hasList = sameProfile && previous.status === 'ready'

  $feeds.set({
    ...previous,
    error: null,
    feeds: sameProfile ? previous.feeds : [],
    interests: sameProfile ? previous.interests : NO_INTERESTS,
    items: sameProfile ? previous.items : [],
    profile,
    status: hasList ? 'ready' : 'loading'
  })

  try {
    const extra: Record<string, number | string> = { limit: ITEM_LIMIT }

    if ($feedSort.get() === 'relevance') {
      extra.sort = 'relevance'
    }

    const query = itemsQuery($feedScope.get(), $feedUnreadOnly.get(), extra)

    const [feeds, items, interests] = await Promise.all([
      call<{ feeds: FeedInfo[] }>(profile, '/feeds'),
      call<{ items: FeedItem[] }>(profile, `/items?${query}`),
      // Interests are a nicety: a failure here must not hide the list.
      call<FeedInterests>(profile, '/interests').catch(() => $feeds.get().interests)
    ])

    if (token === loadToken) {
      $feeds.set({
        ...$feeds.get(),
        error: null,
        feeds: feeds.feeds,
        interests,
        items: items.items,
        profile,
        status: 'ready'
      })
    }
  } catch (error) {
    if (token === loadToken) {
      const current = $feeds.get()

      $feeds.set({ ...current, error: message(error), status: current.status === 'ready' ? 'ready' : 'error' })
    }
  }
}

export function setFeedScope(profile: string, scope: FeedScope) {
  $feedScope.set(scope)

  return loadFeeds(profile)
}

/** Fetch every feed now, then reload. Returns how many new items arrived and which feeds failed. */
export async function scanFeeds(profile: string) {
  $feeds.set({ ...$feeds.get(), scanning: true })

  try {
    const result = await call<{ errors: { error: string; id: number; title: string }[]; new: number }>(
      profile,
      '/scan',
      'POST',
      {}
    )

    await loadFeeds(profile)

    return result
  } finally {
    $feeds.set({ ...$feeds.get(), scanning: false })
  }
}

/** Add a feed by feed or site address; throws the server's readable message on failure. */
export async function addFeed(profile: string, url: string, group: string) {
  const result = await call<{ created: boolean; feed: FeedInfo }>(profile, '/feeds', 'POST', { group, url })

  await loadFeeds(profile)

  return result
}

export async function editFeed(profile: string, id: number, patch: { group?: string; title?: string }) {
  await call(profile, `/feeds/${id}`, 'PATCH', patch)
  await loadFeeds(profile)
}

export async function removeFeed(profile: string, id: number) {
  const scope = $feedScope.get()

  await call(profile, `/feeds/${id}`, 'DELETE')

  if (scope.kind === 'feed' && scope.id === id) {
    $feedScope.set(ALL_FEEDS)
  }

  await loadFeeds(profile)
}

/** The item in full; the server marks it read, and the list reflects that at once. */
export async function openFeedItem(profile: string, id: number): Promise<FeedItem> {
  // The server may fetch the item's page first (a few seconds for a slow site).
  const { item } = await call<{ item: FeedItem }>(profile, `/items/${id}`, 'GET', undefined, OPEN_TIMEOUT_MS)
  const state = $feeds.get()
  const wasUnread = state.items.find(candidate => candidate.id === id)?.read === false

  $feeds.set({
    ...state,
    feeds: wasUnread
      ? state.feeds.map(feed => (feed.id === item.feed_id ? { ...feed, unread: Math.max(0, feed.unread - 1) } : feed))
      : state.feeds,
    items: state.items.map(candidate => (candidate.id === id ? { ...candidate, read: true } : candidate))
  })

  return item
}

export async function markAllRead(profile: string) {
  const scope = $feedScope.get()
  await call(profile, '/items/read', 'POST', {
    all: true,
    ...(scope.kind === 'feed' ? { feed: scope.id } : {}),
    ...(scope.kind === 'group' ? { group: scope.group } : {})
  })
  await loadFeeds(profile)
}

/** Save the interests (one topic per line; empty clears them) and reload, so a re-ranked list shows. */
export async function saveInterests(profile: string, text: string) {
  const interests = await call<FeedInterests>(profile, '/interests', 'PUT', { text })

  $feeds.set({ ...$feeds.get(), interests })
  await loadFeeds(profile)

  return interests
}

export async function importOpml(profile: string, opml: string) {
  const counts = await call<{ added: number; rejected: number; skipped: number }>(profile, '/import', 'POST', { opml })

  await loadFeeds(profile)

  return counts
}

export async function exportOpml(profile: string): Promise<string> {
  return (await call<{ opml: string }>(profile, '/export')).opml
}

export const feedErrorMessage = message
