import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { FeedInfo, FeedItem } from '@/lib/feeds'

const api = vi.fn()

const feed = (over: Partial<FeedInfo> = {}): FeedInfo => ({
  error: '',
  error_count: 0,
  group_name: '',
  id: 1,
  item_count: 2,
  last_checked: null,
  last_ok: null,
  pending: 0,
  site_url: '',
  title: 'Blog',
  unread: 2,
  url: 'https://ex.com/f',
  ...over
})

const item = (id: number, over: Partial<FeedItem> = {}): FeedItem => ({
  author: '',
  feed_id: 1,
  feed_title: 'Blog',
  group_name: '',
  id,
  published: 1_766_400_000,
  read: false,
  summary: '',
  title: `Item ${id}`,
  url: '',
  ...over
})

const calls = () => api.mock.calls.map(([req]) => `${req.method ?? 'GET'} ${req.path}`)

async function load() {
  vi.resetModules()

  return import('./feeds')
}

beforeEach(() => {
  window.localStorage.clear()
  api.mockReset().mockImplementation(async ({ path }: { path: string }) => {
    if (path.startsWith('/api/plugins/feeds/feeds?')) {
      return { feeds: [feed()] }
    }

    if (path.startsWith('/api/plugins/feeds/items?')) {
      return { items: [item(1), item(2)] }
    }

    if (path.startsWith('/api/plugins/feeds/interests')) {
      return { active: false, model_installed: false, text: '' }
    }

    return {}
  })
  Object.assign(window, { hermesDesktop: { api } })
})

describe('feeds store', () => {
  it('loads feeds and unread items of the profile, scoped with ?profile=', async () => {
    const store = await load()

    await store.loadFeeds('embs')

    expect(calls()).toEqual([
      'GET /api/plugins/feeds/feeds?profile=embs',
      'GET /api/plugins/feeds/items?unread=true&limit=150&profile=embs',
      'GET /api/plugins/feeds/interests?profile=embs'
    ])
    expect(store.$feeds.get()).toMatchObject({ profile: 'embs', status: 'ready' })
    expect(store.$feeds.get().items).toHaveLength(2)
  })

  it('narrows the items request to a feed or a group', async () => {
    const store = await load()

    await store.setFeedScope('p', { id: 4, kind: 'feed' })
    await store.setFeedScope('p', { group: 'News', kind: 'group' })

    expect(calls().filter(c => c.includes('/items?'))).toEqual([
      'GET /api/plugins/feeds/items?unread=true&feed=4&limit=150&profile=p',
      'GET /api/plugins/feeds/items?unread=true&group=News&limit=150&profile=p'
    ])
  })

  it('asks the server to rank by interests when that sort is chosen, and remembers it', async () => {
    const store = await load()

    store.setFeedSort('relevance')
    await store.loadFeeds('p')

    expect(calls().find(c => c.includes('/items?'))).toBe(
      'GET /api/plugins/feeds/items?unread=true&limit=150&sort=relevance&profile=p'
    )
    expect((await load()).$feedSort.get()).toBe('relevance')
  })

  it('saves the interests and shows them; a failing interests call does not hide the list', async () => {
    const store = await load()

    api.mockImplementation(async ({ method, path }: { method?: string; path: string }) => {
      if (path.startsWith('/api/plugins/feeds/interests')) {
        if (method === 'PUT') {
          return { active: true, model_installed: true, text: 'rust' }
        }

        throw new Error('old backend')
      }

      return path.includes('/items?') ? { items: [item(1)] } : { feeds: [feed()] }
    })

    await store.loadFeeds('p')
    expect(store.$feeds.get()).toMatchObject({ error: null, status: 'ready' })
    expect(store.$feeds.get().items).toHaveLength(1)

    await store.saveInterests('p', 'rust\n')

    const put = api.mock.calls.map(([req]) => req).find(req => req.method === 'PUT')

    expect(put).toMatchObject({ body: { text: 'rust\n' }, path: '/api/plugins/feeds/interests?profile=p' })
    expect(store.$feeds.get().interests).toEqual({ active: true, model_installed: true, text: 'rust' })
  })

  it('keeps the list on screen when a refresh fails and reports the error beside it', async () => {
    const store = await load()

    await store.loadFeeds('p')
    api.mockRejectedValue(new Error('backend down'))
    await store.loadFeeds('p')

    expect(store.$feeds.get()).toMatchObject({ error: 'backend down', status: 'ready' })
    expect(store.$feeds.get().items).toHaveLength(2)
  })

  it('shows an error state only when there was nothing to show', async () => {
    const store = await load()

    api.mockRejectedValue(new Error('nope'))
    await store.loadFeeds('p')

    expect(store.$feeds.get()).toMatchObject({ error: 'nope', status: 'error' })
  })

  it("does not show one profile's list under another", async () => {
    const store = await load()

    await store.loadFeeds('a')
    api.mockImplementation(() => new Promise(() => undefined)) // the next load never finishes
    void store.loadFeeds('b')

    expect(store.$feeds.get()).toMatchObject({ feeds: [], items: [], profile: 'b', status: 'loading' })
  })

  it("opening an item marks it read in the list and lowers the feed's unread count", async () => {
    const store = await load()

    await store.loadFeeds('p')
    api.mockImplementation(async () => ({ item: item(1, { content: 'Full', read: true }) }))
    const opened = await store.openFeedItem('p', 1)

    expect(opened.content).toBe('Full')
    expect(store.$feeds.get().items.find(i => i.id === 1)?.read).toBe(true)
    expect(store.$feeds.get().feeds[0].unread).toBe(1)

    await store.openFeedItem('p', 1) // already read: no double decrement
    expect(store.$feeds.get().feeds[0].unread).toBe(1)
  })

  it('mark all read sends the scope', async () => {
    const store = await load()

    await store.setFeedScope('p', { group: 'News', kind: 'group' })
    api.mockClear()
    await store.markAllRead('p')

    expect(api.mock.calls[0][0]).toMatchObject({
      body: { all: true, group: 'News' },
      method: 'POST',
      path: '/api/plugins/feeds/items/read?profile=p'
    })
  })

  it('removing the feed that is the current scope goes back to all feeds', async () => {
    const store = await load()

    await store.setFeedScope('p', { id: 1, kind: 'feed' })
    await store.removeFeed('p', 1)

    expect(store.$feedScope.get()).toEqual({ kind: 'all' })
    expect(calls()).toContain('DELETE /api/plugins/feeds/feeds/1?profile=p')
  })

  it('add / edit / import / export call the API and reload', async () => {
    const store = await load()

    api.mockImplementation(async ({ path }: { path: string }) => {
      if (path.includes('/feeds?') && !path.includes('profile=p&')) {
        return path.startsWith('/api/plugins/feeds/feeds?') ? { feeds: [] } : { created: true, feed: feed() }
      }

      if (path.includes('/export')) {
        return { opml: '<opml/>' }
      }

      return path.includes('/items?') ? { items: [] } : { added: 2, rejected: 0, skipped: 1 }
    })

    await store.addFeed('p', 'example.com', 'News')
    await store.editFeed('p', 1, { group: 'Dev' })
    expect(await store.importOpml('p', '<opml/>')).toEqual({ added: 2, rejected: 0, skipped: 1 })
    expect(await store.exportOpml('p')).toBe('<opml/>')

    const sent = api.mock.calls.map(([req]) => req).filter(req => req.method && req.method !== 'GET')

    expect(sent.map(r => [r.method, r.body])).toEqual([
      ['POST', { group: 'News', url: 'example.com' }],
      ['PATCH', { group: 'Dev' }],
      ['POST', { opml: '<opml/>' }]
    ])
  })

  it('a failed add throws the server message so the form can show it', async () => {
    const store = await load()

    api.mockRejectedValue(new Error('HTTP 404 Not Found'))
    await expect(store.addFeed('p', 'https://x', '')).rejects.toThrow('HTTP 404')
  })

  it('remembers the unread-only choice', async () => {
    const store = await load()

    expect(store.$feedUnreadOnly.get()).toBe(true)
    store.setFeedUnreadOnly(false)

    const again = await load()

    expect(again.$feedUnreadOnly.get()).toBe(false)
  })
})
