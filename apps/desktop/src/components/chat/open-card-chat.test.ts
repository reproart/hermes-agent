import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { DirectionCard } from '@/lib/direction-cards'
import { $newChatProfile } from '@/store/profile'

const inserts: string[] = []

vi.mock('@/app/chat/composer/focus', () => ({
  requestComposerFocus: vi.fn(),
  requestComposerInsert: (text: string) => inserts.push(text)
}))

const api = vi.fn()

const card = (patch: Partial<DirectionCard> = {}): DirectionCard => ({
  assignee: null,
  body: null,
  chat_session_id: null,
  id: 't1',
  priority: 0,
  status: 'todo',
  title: 'Check web search',
  ...patch
})

beforeEach(() => {
  inserts.length = 0
  api.mockReset()
  api.mockResolvedValue({})
  ;(globalThis as unknown as { window: unknown }).window = {
    hermesDesktop: { api },
    setTimeout: (fn: () => void) => {
      fn()

      return 0
    }
  }
  $newChatProfile.set(null)
})

describe('openCardChat', () => {
  it('opens the card chat when the session still exists', async () => {
    const { openCardChat } = await import('./open-card-chat')
    const navigate = vi.fn()

    await openCardChat(card({ chat_session_id: 'live' }), 'acme', { navigate, pathname: '/' })

    expect(navigate).toHaveBeenCalledWith('/live')
    expect(inserts).toEqual([])
    expect(api.mock.calls.some(([req]) => req.method === 'PATCH')).toBe(false)
  })

  it('a deleted chat is unlinked and the card starts over from its text', async () => {
    const { openCardChat } = await import('./open-card-chat')
    const navigate = vi.fn()

    api.mockImplementation(async ({ path }: { path: string }) => {
      if (path.startsWith('/api/sessions/')) {
        throw new Error('404: {"detail":"Session not found"}')
      }

      return {}
    })

    await openCardChat(card({ chat_session_id: 'gone' }), 'acme', { navigate, pathname: '/' })

    // Never navigates to the dead session; prefills a new chat in the direction's profile.
    expect(navigate).not.toHaveBeenCalledWith('/gone')
    expect(inserts).toEqual(['Check web search\n\nCard: t1'])
    expect($newChatProfile.get()).toBe('acme')

    const unlink = api.mock.calls.map(([req]) => req).find(req => req.method === 'PATCH')

    expect(unlink.body).toEqual({ chat_session_id: '' })
  })
})
