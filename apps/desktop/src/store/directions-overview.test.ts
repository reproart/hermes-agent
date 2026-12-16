import { beforeEach, describe, expect, it, vi } from 'vitest'

import { $overview, loadOverview } from './directions-overview'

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
  $overview.set({ directions: [], error: null, overview: { agents: [], mine: [], stuck: [] }, status: 'idle' })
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

    $overview.set({ directions: [], error: null, overview: { agents: [], mine: [], stuck: [] }, status: 'idle' })
    await loadOverview()

    expect($overview.get().status).toBe('error')
  })
})
