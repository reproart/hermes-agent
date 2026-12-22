import { describe, expect, it } from 'vitest'

import {
  ALL_FEEDS,
  type FeedInfo,
  type FeedItem,
  filterItems,
  groupFeeds,
  itemMarkdown,
  itemsQuery,
  unreadIn
} from './feeds'

const feed = (id: number, title: string, group = '', unread = 0): FeedInfo => ({
  error: '',
  error_count: 0,
  group_name: group,
  id,
  item_count: unread,
  last_checked: null,
  last_ok: null,
  pending: 0,
  site_url: '',
  title,
  unread,
  url: `https://ex.com/${id}`
})

const item = (over: Partial<FeedItem> = {}): FeedItem => ({
  author: 'Ann',
  feed_id: 1,
  feed_title: 'Blog',
  group_name: '',
  id: 1,
  published: 1_766_400_000,
  read: false,
  summary: 'Short summary',
  title: 'Hello',
  url: 'https://ex.com/a',
  ...over
})

describe('groupFeeds', () => {
  it('sorts named groups A→Z, puts ungrouped last, and sums unread per group', () => {
    const groups = groupFeeds([
      feed(1, 'b', 'News', 2),
      feed(2, 'a', '', 1),
      feed(3, 'c', 'Dev', 4),
      feed(4, 'a', 'News', 1)
    ])

    expect(groups.map(g => g.name)).toEqual(['Dev', 'News', ''])
    expect(groups.find(g => g.name === 'News')?.unread).toBe(3)
    expect(groups.find(g => g.name === 'News')?.feeds.map(f => f.id)).toEqual([4, 1])
  })

  it('falls back to the address for a feed without a title', () => {
    expect(groupFeeds([feed(1, '', 'G')])[0].feeds[0].url).toBe('https://ex.com/1')
  })
})

describe('itemsQuery', () => {
  it('encodes scope, unread and extras', () => {
    expect(itemsQuery(ALL_FEEDS, false)).toBe('')
    expect(itemsQuery({ id: 7, kind: 'feed' }, true)).toBe('unread=true&feed=7')
    expect(itemsQuery({ group: 'Новости & Co', kind: 'group' }, false, { limit: 50 })).toBe(
      'group=%D0%9D%D0%BE%D0%B2%D0%BE%D1%81%D1%82%D0%B8+%26+Co&limit=50'
    )
  })
})

describe('filterItems', () => {
  const items = [
    item({ id: 1, title: 'Rust 2027 released' }),
    item({ id: 2, title: 'Cooking', feed_title: 'Food', summary: 'borscht recipe' })
  ]

  it('matches every word across title, feed, summary and author', () => {
    expect(filterItems(items, 'rust released').map(i => i.id)).toEqual([1])
    expect(filterItems(items, 'food borscht').map(i => i.id)).toEqual([2])
    expect(filterItems(items, 'rust borscht')).toEqual([])
  })

  it('returns everything for an empty query', () => {
    expect(filterItems(items, '  ')).toHaveLength(2)
  })
})

describe('itemMarkdown', () => {
  it('starts with the title as a heading, then source, link and text', () => {
    const md = itemMarkdown(item({ content: 'Full text here' }))

    expect(md.startsWith('# Hello\n\nBlog · Ann · 2025-12-22')).toBe(true)
    expect(md).toContain('\nhttps://ex.com/a\n')
    expect(md.trimEnd().endsWith('Full text here')).toBe(true)
    expect(md.endsWith('\n')).toBe(true)
  })

  it('uses the summary when there is no content and survives missing parts', () => {
    expect(itemMarkdown(item({ author: '', url: '' }))).toBe('# Hello\n\nBlog · 2025-12-22\n\nShort summary\n')
  })
})

describe('unreadIn', () => {
  const feeds = [feed(1, 'a', 'G', 2), feed(2, 'b', 'G', 3), feed(3, 'c', '', 5)]

  it('counts a scope', () => {
    expect(unreadIn(feeds, ALL_FEEDS)).toBe(10)
    expect(unreadIn(feeds, { group: 'G', kind: 'group' })).toBe(5)
    expect(unreadIn(feeds, { id: 3, kind: 'feed' })).toBe(5)
  })
})
