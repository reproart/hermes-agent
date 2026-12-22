import { beforeEach, describe, expect, it, vi } from 'vitest'

import { $overview, loadOverview, updateOverviewCard } from './directions-overview'

const api = vi.fn()

const task = (id: string, status: string, assignee: null | string = null) => ({
  assignee,
  body: null,
  chat_session_id: null,
  id,
  priority: 0,
  status,
  title: `card ${id}`
})

const boards: Record<string, { name: string; tasks: ReturnType<typeof task>[] }[]> = {
  acme: [
    { name: 'todo', tasks: [task('a1', 'todo')] },
    { name: 'blocked', tasks: [task('a2', 'blocked', 'acme')] },
    { name: 'done', tasks: [task('a3', 'done')] }
  ],
  home: [{ name: 'ready', tasks: [task('h1', 'ready', 'home')] }]
}

beforeEach(() => {
  api.mockReset()
  ;(globalThis as unknown as { window: unknown }).window = { hermesDesktop: { api } }
  $overview.set({ directions: [], error: null, overview: { agents: [], mine: [], overdue: [], soon: [], stuck: [], today: [] }, status: 'idle' })
  api.mockImplementation(async ({ path }: { path: string }) => {
    if (path.endsWith('/boards')) {
      return { boards: [{ slug: 'acme' }, { slug: 'home' }] }
    }

    const slug = new URL(`http://x${path}`).searchParams.get('board') ?? ''

    return { columns: boards[slug] }
  })
})

describe('loadOverview', () => {
  it('merges every board, tags cards with their direction and counts per direction', async () => {
    await loadOverview()

    const { directions, overview, status } = $overview.get()

    expect(status).toBe('ready')
    expect(overview.mine.map(c => `${c.direction}/${c.id}`)).toEqual(['acme/a1'])
    expect(overview.agents.map(c => `${c.direction}/${c.id}`)).toEqual(['home/h1'])
    expect(overview.stuck.map(c => `${c.direction}/${c.id}`)).toEqual(['acme/a2'])
    expect(directions).toEqual([
      { counts: { agents: 0, mine: 1, stuck: 1 }, slug: 'acme' },
      { counts: { agents: 1, mine: 0, stuck: 0 }, slug: 'home' }
    ])
  })

  it('keeps the overview on screen when a refresh fails, and errors only when it never loaded', async () => {
    await loadOverview()
    api.mockRejectedValue(new Error('boom'))
    await loadOverview()

    expect($overview.get().status).toBe('ready')
    expect($overview.get().error).toBe('boom')
    expect($overview.get().overview.mine).toHaveLength(1)

    $overview.set({ directions: [], error: null, overview: { agents: [], mine: [], overdue: [], soon: [], stuck: [], today: [] }, status: 'idle' })
    await loadOverview()

    expect($overview.get().status).toBe('error')
  })

  it('changes a card on its own board and keeps the failure visible after reloading', async () => {
    await loadOverview()

    const card = $overview.get().overview.mine[0]

    await updateOverviewCard(card, { due_date: '2027-01-05' })
    expect(api).toHaveBeenCalledWith({
      body: { due_date: '2027-01-05' },
      method: 'PATCH',
      path: '/api/plugins/kanban/tasks/a1?board=acme'
    })

    const serve = api.getMockImplementation()

    api.mockImplementation(async req => {
      if (req.method === 'PATCH') {
        throw new Error('409: running')
      }

      return serve?.(req)
    })
    await updateOverviewCard(card, { status: 'done' })
    expect($overview.get()).toMatchObject({ error: '409: running', status: 'ready' })
  })
})
