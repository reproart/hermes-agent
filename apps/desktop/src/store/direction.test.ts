import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { DirectionCard } from '@/lib/direction-cards'

import {
  $direction,
  $pendingCardChat,
  addCardComment,
  archiveCards,
  attachFilesToCard,
  beginCardChat,
  clearCardReminder,
  createCard,
  deleteCard,
  deleteCardAttachment,
  deleteCardComment,
  dropCard,
  editCardComment,
  linkPendingCardChat,
  loadCardDetails,
  loadDirection,
  moveCard,
  moveCardToDirection,
  renameCard,
  retryCard,
  sessionExists,
  setCardBody,
  setCardDone,
  setCardOwner,
  setCardReminder,
  unlinkCardChat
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
  it('reads the board named after the profile and lists open cards, then finished ones', async () => {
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
    expect($direction.get().cards.map(c => c.id)).toEqual(['t1', 'd'])
  })

  it('never blanks a list that is already shown when a refresh fails', async () => {
    api.mockImplementation(async ({ path }: { path: string }) =>
      path.includes('/board?') ? { columns: [{ name: 'todo', tasks: [card(), card({ id: 't2' })] }] } : {}
    )
    await loadDirection('acme')

    api.mockRejectedValue(new Error('boom'))
    await loadDirection('acme')

    expect($direction.get().status).toBe('ready')
    expect($direction.get().error).toBe('boom')
    expect($direction.get().cards.map(c => c.id)).toEqual(['t1', 't2'])
  })

  it('falls into the error state when nothing was ever loaded (so the start screen shows the plain intro)', async () => {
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
    expect(beginCardChat('acme', card({ body: 'details' }))).toBe('Write the plan\n\ndetails\n\nCard: t1')

    await linkPendingCardChat('stored-1', 'Write the plan\n\ndetails\n\nCard: t1')
    await linkPendingCardChat('stored-2', 'Write the plan\n\ndetails')

    const links = api.mock.calls.map(([req]) => req).filter(req => req.method === 'PATCH')

    expect(links).toHaveLength(1)
    expect(links[0].path).toBe('/api/plugins/kanban/tasks/t1?board=acme')
    expect(links[0].body).toEqual({ chat_session_id: 'stored-1' })
    expect($pendingCardChat.get()).toBeNull()
  })

  it('does not bind an unrelated chat when the prefilled card text was replaced', async () => {
    beginCardChat('acme', card())

    await linkPendingCardChat('stored-1', 'something else entirely')

    expect(api).not.toHaveBeenCalled()
    expect($pendingCardChat.get()).toBeNull()
  })

  it('does nothing when no card chat is pending', async () => {
    await linkPendingCardChat('stored-1')

    expect(api).not.toHaveBeenCalled()
  })
})

describe('mutations keep every other card on screen', () => {
  const twoCards = { columns: [{ name: 'ready', tasks: [card(), card({ id: 't2', title: 'second' })] }] }

  beforeEach(async () => {
    api.mockImplementation(async ({ path }: { path: string }) => (path.includes('/board?') ? twoCards : {}))
    await loadDirection('acme')
  })

  it('checking one card marks only that card done', async () => {
    const pending = setCardDone('acme', card(), true)

    // Optimistic: visible before the server answers, and the other card is untouched.
    expect($direction.get().cards.map(c => `${c.id}:${c.status}`)).toEqual(['t1:done', 't2:todo'])
    await pending

    const patch = api.mock.calls.map(([req]) => req).find(req => req.method === 'PATCH')

    expect(patch.path).toBe('/api/plugins/kanban/tasks/t1?board=acme')
    expect(patch.body).toEqual({ status: 'done' })
  })

  it('a failed request resyncs and reports the error without losing the list', async () => {
    api.mockImplementation(async ({ method, path }: { method?: string; path: string }) => {
      if (method === 'PATCH') {
        throw new Error('conflict')
      }

      return path.includes('/board?') ? twoCards : {}
    })

    await setCardDone('acme', card(), true)

    expect($direction.get().cards.map(c => c.id)).toEqual(['t1', 't2'])
    expect($direction.get().cards[0].status).toBe('todo')
    expect($direction.get().error).toBe('conflict')
  })

  it('unchecking reopens as todo; rename and delete hit the right endpoints', async () => {
    await setCardDone('acme', card({ status: 'done' }), false)
    await renameCard('acme', card(), '  renamed  ')
    await renameCard('acme', card(), 'Write the plan')
    await deleteCard('acme', card())

    const calls = api.mock.calls.map(([req]) => req).filter(req => req.method === 'PATCH' || req.method === 'DELETE')

    expect(calls.map(c => `${c.method} ${c.path}`)).toEqual([
      'PATCH /api/plugins/kanban/tasks/t1?board=acme',
      'PATCH /api/plugins/kanban/tasks/t1?board=acme',
      'DELETE /api/plugins/kanban/tasks/t1?board=acme'
    ])
    expect(calls[0].body).toEqual({ status: 'todo' })
    expect(calls[1].body).toEqual({ title: 'renamed' })
  })
})

describe('card reminders', () => {
  const when = Date.parse('2030-12-17T06:00:00Z')

  beforeEach(async () => {
    api.mockImplementation(async ({ method, path }: { method?: string; path: string }) => {
      if (path.includes('/board?')) {
        return { columns: [{ name: 'todo', tasks: [card()] }] }
      }

      return method === 'POST' && path.startsWith('/api/cron/jobs') ? { id: 'job-9' } : {}
    })
    await loadDirection('acme')
  })

  const sent = () => api.mock.calls.map(([req]) => req)

  it('creates a one-shot job in the default cron, then links it to the card', async () => {
    await setCardReminder('acme', card({ body: 'details' }), when, 'telegram')

    const post = sent().find(req => req.method === 'POST' && req.path.startsWith('/api/cron/jobs'))
    const link = sent().find(req => req.method === 'PATCH')

    expect(post.path).toBe('/api/cron/jobs?profile=default')
    expect(post.body).toMatchObject({
      deliver: 'telegram',
      name: 'Reminder: Write the plan',
      schedule: '2030-12-17T06:00:00.000Z'
    })
    expect(post.body.prompt).toContain('Direction: acme')
    expect(post.body.prompt).toContain('Details: details')
    expect(link.path).toBe('/api/plugins/kanban/tasks/t1?board=acme')
    expect(link.body).toEqual({ reminder_at: when / 1000, reminder_job_id: 'job-9' })
  })

  it('replaces an existing reminder instead of leaving the old job behind', async () => {
    await setCardReminder('acme', card({ reminder_at: 1, reminder_job_id: 'old' }), when, 'local')

    const calls = sent().map(req => `${req.method ?? 'GET'} ${req.path}`)

    expect(calls).toContain('DELETE /api/cron/jobs/old?profile=default')
    expect(calls.indexOf('DELETE /api/cron/jobs/old?profile=default')).toBeLessThan(
      calls.findIndex(c => c.startsWith('POST /api/cron/jobs'))
    )
  })

  it('removes the new job if it can not be linked to the card', async () => {
    api.mockImplementation(async ({ method, path }: { method?: string; path: string }) => {
      if (method === 'PATCH') {
        throw new Error('link failed')
      }

      if (path.includes('/board?')) {
        return { columns: [{ name: 'todo', tasks: [card()] }] }
      }

      return method === 'POST' && path.startsWith('/api/cron/jobs') ? { id: 'job-9' } : {}
    })

    await setCardReminder('acme', card(), when, 'local')

    expect(sent().some(req => req.method === 'DELETE' && req.path.startsWith('/api/cron/jobs/job-9'))).toBe(true)
    expect($direction.get().error).toBe('link failed')
  })

  it('cancelling deletes the cron job and clears the card', async () => {
    await clearCardReminder('acme', card({ reminder_at: when / 1000, reminder_job_id: 'job-9' }))

    const calls = sent().map(req => `${req.method ?? 'GET'} ${req.path}`)

    expect(calls).toContain('DELETE /api/cron/jobs/job-9?profile=default')
    expect(sent().find(req => req.method === 'PATCH').body).toEqual({ reminder_job_id: '' })
  })
})

describe('board upkeep', () => {
  const cards = [card({ id: 'a' }), card({ id: 'b' }), card({ id: 'c', status: 'done' })]

  beforeEach(async () => {
    api.mockImplementation(async ({ path }: { path: string }) =>
      path.includes('/board?') ? { columns: [{ name: 'todo', tasks: cards }] } : {}
    )
    await loadDirection('acme')
  })

  const patches = () =>
    api.mock.calls
      .map(([req]) => req)
      .filter(req => req.method === 'PATCH')
      .map(req => ({ body: req.body, id: req.path.match(/tasks\/(\w+)\?/)?.[1] }))

  it('moving a card renumbers priorities and only writes the cards that changed', async () => {
    const pending = moveCard('acme', card({ id: 'b' }), -1)

    // Optimistic: b is already above a on screen.
    expect(
      $direction
        .get()
        .cards.map(c => c.id)
        .slice(0, 2)
    ).toEqual(['b', 'a'])
    await pending

    expect(patches()).toEqual([
      { body: { priority: 2 }, id: 'b' },
      { body: { priority: 1 }, id: 'a' }
    ])
  })

  it('does not touch finished cards when moving, and does nothing at the top', async () => {
    await moveCard('acme', card({ id: 'a' }), -1)

    expect(patches()).toEqual([])
  })

  it('saves the description only when it changed', async () => {
    await setCardBody('acme', card({ body: 'same' }), 'same')
    await setCardBody('acme', card({ body: null }), 'new text')

    expect(patches()).toEqual([{ body: { body: 'new text' }, id: 't1' }])
  })

  it('archiving removes the cards from the list and archives them on the board', async () => {
    const pending = archiveCards('acme', [card({ id: 'c', status: 'done' })])

    expect($direction.get().cards.map(c => c.id)).toEqual(['a', 'b'])
    await pending

    expect(patches()).toEqual([{ body: { status: 'archived' }, id: 'c' }])
  })

  it('reads the agent outcome (summary first) and comments of a card', async () => {
    api.mockResolvedValue({
      comments: [{ author: 'agent', body: 'hi', created_at: 1, id: 1 }],
      task: { latest_summary: 'did it', result: 'raw' }
    })

    expect(await loadCardDetails('acme', 'a')).toEqual({
      attachments: [],
      comments: [{ author: 'agent', body: 'hi', created_at: 1, id: 1 }],
      failure: null,
      outcome: 'did it'
    })

    api.mockResolvedValue({ comments: [], task: { latest_summary: null, result: 'raw' } })

    expect((await loadCardDetails('acme', 'a')).outcome).toBe('raw')
  })

  it('posts a comment as the user to the card on its board', async () => {
    await addCardComment('acme', 'a', 'note')

    const post = api.mock.calls.map(([req]) => req).find(req => req.method === 'POST')

    expect(post.path).toBe('/api/plugins/kanban/tasks/a/comments?board=acme')
    expect(post.body).toEqual({ author: 'me', body: 'note' })
  })
})

describe('drag and drop, comment edits and files', () => {
  const cards = [card({ id: 'a' }), card({ id: 'b' }), card({ id: 'c' })]

  beforeEach(async () => {
    api.mockImplementation(async ({ path }: { path: string }) =>
      path.includes('/board?') ? { columns: [{ name: 'todo', tasks: cards }] } : {}
    )
    await loadDirection('acme')
  })

  const sent = () => api.mock.calls.map(([req]) => req)

  it('dropping a card on another moves it there and writes only the changed priorities', async () => {
    const pending = dropCard('acme', card({ id: 'c' }), card({ id: 'a' }))

    expect($direction.get().cards.map(c => c.id)).toEqual(['c', 'a', 'b'])
    await pending

    expect(
      sent()
        .filter(req => req.method === 'PATCH')
        .map(req => req.body.priority)
        .sort()
    ).toEqual([1, 2, 3])
  })

  it('edits and deletes a comment by id on the card board', async () => {
    await editCardComment('acme', 7, 'new text')
    await deleteCardComment('acme', 7)

    expect(
      sent()
        .slice(-2)
        .map(req => `${req.method} ${req.path}`)
    ).toEqual(['PATCH /api/plugins/kanban/comments/7?board=acme', 'DELETE /api/plugins/kanban/comments/7?board=acme'])
    expect(sent().find(req => req.method === 'PATCH' && req.path.includes('/comments/')).body).toEqual({
      body: 'new text'
    })
  })

  it('uploads each picked file as base64 with its name and type, and can remove one', async () => {
    const readFileDataUrl = vi.fn(
      async (path: string) => `data:text/plain;base64,${path.endsWith('a.txt') ? 'YQ==' : 'Yg=='}`
    )

    ;(globalThis as unknown as { window: unknown }).window = {
      hermesDesktop: {
        api,
        readFileDataUrl,
        selectPaths: vi.fn(async () => ['/tmp/dir/a.txt', 'C:\\Users\\me\\b.txt'])
      }
    }

    expect(await attachFilesToCard('acme', 't1')).toBe(2)

    const uploads = sent().filter(req => req.path.includes('/attachments/base64'))

    expect(uploads.map(req => req.path)).toEqual([
      '/api/plugins/kanban/tasks/t1/attachments/base64?board=acme',
      '/api/plugins/kanban/tasks/t1/attachments/base64?board=acme'
    ])
    expect(uploads.map(req => req.body)).toEqual([
      { content_base64: 'data:text/plain;base64,YQ==', content_type: 'text/plain', filename: 'a.txt' },
      { content_base64: 'data:text/plain;base64,Yg==', content_type: 'text/plain', filename: 'b.txt' }
    ])

    await deleteCardAttachment('acme', 5)

    expect(sent().at(-1)).toMatchObject({ method: 'DELETE', path: '/api/plugins/kanban/attachments/5?board=acme' })
  })
})

describe('stuck cards and dead chats', () => {
  beforeEach(async () => {
    api.mockImplementation(async ({ path }: { path: string }) =>
      path.includes('/board?')
        ? { columns: [{ name: 'blocked', tasks: [card({ chat_session_id: 'gone', status: 'blocked' })] }] }
        : {}
    )
    await loadDirection('acme')
  })

  const sent = () => api.mock.calls.map(([req]) => req)

  it('a session counts as gone only on a definite 404', async () => {
    api.mockResolvedValueOnce({ id: 's1' })
    expect(await sessionExists('acme', 's1')).toBe(true)

    api.mockRejectedValueOnce(new Error('404: {"detail":"Session not found"}'))
    expect(await sessionExists('acme', 's1')).toBe(false)

    // A flaky backend must not unlink a live chat.
    api.mockRejectedValueOnce(new Error('timeout after 15000ms'))
    expect(await sessionExists('acme', 's1')).toBe(true)
    api.mockRejectedValueOnce(new Error('500: boom'))
    expect(await sessionExists('acme', 's1')).toBe(true)

    // Read through the primary backend: the profile is a query param, never a routing key.
    const read = sent().find(req => req.path.startsWith('/api/sessions/'))

    expect(read.path).toBe('/api/sessions/s1?profile=acme')
    expect(read).not.toHaveProperty('profile')
  })

  it('unlinking clears the chat on screen at once and on the board', async () => {
    const pending = unlinkCardChat('acme', card({ chat_session_id: 'gone' }))

    expect($direction.get().cards[0].chat_session_id).toBeNull()
    await pending

    expect(sent().find(req => req.method === 'PATCH').body).toEqual({ chat_session_id: '' })
  })

  it('retrying a stuck card puts it back in the queue', async () => {
    const pending = retryCard('acme', card({ status: 'blocked' }))

    expect($direction.get().cards[0].status).toBe('ready')
    await pending

    expect(sent().find(req => req.method === 'PATCH').body).toEqual({ status: 'ready' })
  })

  it('reads why a card is stuck', async () => {
    api.mockResolvedValue({
      comments: [],
      task: { last_failure_error: 'worker crashed: no model', latest_summary: null }
    })

    expect((await loadCardDetails('acme', 't1')).failure).toBe('worker crashed: no model')
  })
})

describe('moving a card to another direction', () => {
  beforeEach(async () => {
    api.mockImplementation(async ({ path }: { path: string }) =>
      path.includes('/board?') ? { columns: [{ name: 'todo', tasks: [card({ id: 'a' }), card({ id: 'b' })] }] } : {}
    )
    await loadDirection('acme')
  })

  it('takes the card off this board at once and asks the server to move it by board slug', async () => {
    const pending = moveCardToDirection('acme', card({ id: 'a' }), 'Home')

    expect($direction.get().cards.map(c => c.id)).toEqual(['b'])
    await pending

    const move = api.mock.calls.map(([req]) => req).find(req => req.method === 'POST')

    expect(move.path).toBe('/api/plugins/kanban/tasks/a/move?board=acme')
    expect(move.body).toEqual({ to_board: 'home' })
  })

  it('a refused move (e.g. running card) brings the card back and shows why', async () => {
    api.mockImplementation(async ({ method, path }: { method?: string; path: string }) => {
      if (method === 'POST') {
        throw new Error('409: {"detail":"a running card can\'t be moved"}')
      }

      return path.includes('/board?')
        ? { columns: [{ name: 'todo', tasks: [card({ id: 'a' }), card({ id: 'b' })] }] }
        : {}
    })

    await moveCardToDirection('acme', card({ id: 'a' }), 'home')

    expect($direction.get().cards.map(c => c.id)).toEqual(['a', 'b'])
    expect($direction.get().error).toContain('running card')
  })
})
