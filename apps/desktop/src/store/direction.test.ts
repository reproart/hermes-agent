import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { DirectionCard } from '@/lib/direction-cards'

import {
  $direction,
  $pendingCardChat,
  beginCardChat,
  createCard,
  linkPendingCardChat,
  loadDirection,
  setCardOwner
} from './direction'

const card = (patch: Partial<DirectionCard> = {}): DirectionCard => ({
  assignee: null,
  body: null,
  chat_session_id: null,
  id: 't1',
  priority: 0,
  status: 'todo',
  title: 'Write the plan',
  ...patch
})

const api = vi.fn()

const emptyBoard = { columns: [{ name: 'todo', tasks: [] }] }

beforeEach(() => {
  api.mockReset()
  api.mockResolvedValue(emptyBoard)
  ;(globalThis as unknown as { window: unknown }).window = { hermesDesktop: { api } }
  $direction.set({ cards: [], error: null, profile: '', status: 'idle' })
  $pendingCardChat.set(null)
})

const calls = () => api.mock.calls.map(([req]) => `${req.method ?? 'GET'} ${req.path}`)

describe('loadDirection', () => {
  it('reads the board named after the profile and lists its open cards', async () => {
    api.mockImplementation(async ({ path }: { path: string }) =>
      path.includes('/board?')
        ? {
            columns: [
              { name: 'todo', tasks: [card()] },
              { name: 'done', tasks: [card({ id: 'd', status: 'done' })] }
            ]
          }
        : {}
    )

    await loadDirection('acme')

    expect(calls()).toContain('GET /api/plugins/kanban/board?board=acme')
    expect($direction.get().status).toBe('ready')
    expect($direction.get().cards.map(c => c.id)).toEqual(['t1'])
  })

  it('falls into the error state (so the start screen can show the plain intro)', async () => {
    api.mockRejectedValue(new Error('no kanban here'))

    await loadDirection('acme')

    expect($direction.get()).toMatchObject({ error: 'no kanban here', profile: 'acme', status: 'error' })
  })
})

describe('card ownership', () => {
  it('a card for me is created without an assignee, one for the agent is assigned to the direction profile', async () => {
    await createCard('acme', 'mine', 'me')
    await createCard('acme', 'theirs', 'agent')

    const posts = api.mock.calls.map(([req]) => req).filter(req => req.method === 'POST' && req.path.includes('/tasks'))

    expect(posts[0].body).toEqual({ title: 'mine' })
    expect(posts[1].body).toEqual({ assignee: 'acme', title: 'theirs' })
  })

  it('handing a card back to me clears the assignee; handing it over makes it ready', async () => {
    await setCardOwner('acme', card({ assignee: 'acme', status: 'ready' }), 'me')
    await setCardOwner('acme', card(), 'agent')

    const patches = api.mock.calls.map(([req]) => req).filter(req => req.method === 'PATCH')

    expect(patches[0].body).toEqual({ assignee: '' })
    expect(patches[1].body).toEqual({ assignee: 'acme', status: 'ready' })
  })

  it('ignores a blank title', async () => {
    await createCard('acme', '   ', 'me')

    expect(api).not.toHaveBeenCalled()
  })
})

describe('one chat per card', () => {
  it('prefills the card text and binds the session created next to that card, once', async () => {
    expect(beginCardChat('acme', card({ body: 'details' }))).toBe('Write the plan\n\ndetails')

    await linkPendingCardChat('stored-1')
    await linkPendingCardChat('stored-2')

    const links = api.mock.calls.map(([req]) => req).filter(req => req.method === 'PATCH')

    expect(links).toHaveLength(1)
    expect(links[0].path).toBe('/api/plugins/kanban/tasks/t1?board=acme')
    expect(links[0].body).toEqual({ chat_session_id: 'stored-1' })
    expect($pendingCardChat.get()).toBeNull()
  })

  it('does nothing when no card chat is pending', async () => {
    await linkPendingCardChat('stored-1')

    expect(api).not.toHaveBeenCalled()
  })
})
