import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { FeedItem } from '@/lib/feeds'

const requestComposerInsert = vi.fn()
const requestComposerFocus = vi.fn()

vi.mock('@/app/chat/composer/focus', () => ({
  requestComposerFocus: () => requestComposerFocus(),
  requestComposerInsert: (...args: unknown[]) => requestComposerInsert(...args)
}))

const item = (over: Partial<FeedItem> = {}): FeedItem => ({
  author: '',
  content: 'The article text',
  feed_id: 1,
  feed_title: 'Blog',
  group_name: '',
  id: 1,
  published: 1_766_400_000,
  read: true,
  summary: '',
  title: 'Big story',
  url: 'https://ex.com/story',
  ...over
})

beforeEach(() => {
  vi.useFakeTimers()
  requestComposerInsert.mockReset()
  requestComposerFocus.mockReset()
})

describe('feedItemPrompt', () => {
  it('puts the question first, then the item with its link and text', async () => {
    const { feedItemPrompt } = await import('./ask-about-feed-item')
    const text = feedItemPrompt(item(), 'What matters?')

    expect(text.startsWith('What matters?\n\n# Big story')).toBe(true)
    expect(text).toContain('https://ex.com/story')
    expect(text).toContain('The article text')
  })

  it('cuts a very long text so the composer is not flooded', async () => {
    const { feedItemPrompt, MAX_ASK_CHARS } = await import('./ask-about-feed-item')
    const text = feedItemPrompt(item({ content: 'word '.repeat(5000) }), 'Q')

    expect(text.length).toBeLessThan(MAX_ASK_CHARS + 100)
    expect(text.endsWith('…')).toBe(true)
  })
})

describe('askAboutFeedItem', () => {
  it('on the new-chat route: selects the profile and fills the composer at once', async () => {
    const { askAboutFeedItem } = await import('./ask-about-feed-item')
    const { $newChatProfile } = await import('@/store/profile')
    const navigate = vi.fn()

    askAboutFeedItem(item(), 'embs', 'Q?', { navigate, pathname: '/' })

    expect($newChatProfile.get()).toBe('embs')
    expect(navigate).not.toHaveBeenCalled()
    expect(requestComposerInsert).toHaveBeenCalledWith(expect.stringContaining('Q?'), { mode: 'block' })
    expect(requestComposerFocus).toHaveBeenCalled()
  })

  it('from another page: opens a new chat first, then fills the composer after the route settles', async () => {
    const { askAboutFeedItem } = await import('./ask-about-feed-item')
    const navigate = vi.fn()

    askAboutFeedItem(item(), 'embs', 'Q?', { navigate, pathname: '/feeds' })

    expect(navigate).toHaveBeenCalledWith('/')
    expect(requestComposerInsert).not.toHaveBeenCalled()
    vi.advanceTimersByTime(300)
    expect(requestComposerInsert).toHaveBeenCalledTimes(1)
  })
})
