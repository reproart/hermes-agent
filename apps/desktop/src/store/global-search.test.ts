import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { NoteHit, SearchSource } from '@/lib/search-hits'

import { $notesDirs } from './direction-notes'
import { $search, setSearchQuery } from './global-search'

type Answer = (path: string, body?: { path: string }) => unknown

const api = vi.fn()
const list = vi.fn()

const card = (title: string) => ({
  assignee: null,
  board: 'acme',
  due_date: null,
  id: `t_${title}`,
  snippet: '',
  status: 'todo',
  title
})

const note = (path: string, relevance: number, section = '') => ({
  file: path.split('/').pop(),
  matched_by: 'meaning',
  path,
  relevance,
  score: relevance,
  section,
  text: section
})

function serve(answers: Record<string, Answer>) {
  api.mockImplementation(async ({ body, path }: { body?: { path: string }; path: string }) => {
    const key = Object.keys(answers).find(prefix => path.startsWith(prefix))

    return key ? answers[key](path, body) : { results: [] }
  })
}

const CARDS = '/api/plugins/kanban/search'
const CHATS = '/api/sessions/search'
const NOTES = '/api/semantic-search/search'
const STATUS = '/api/semantic-search/status'

const settle = () => vi.advanceTimersByTimeAsync(1_000)
const titles = (source: SearchSource) => $search.get().sections[source].hits.map(hit => hit.title)

beforeEach(() => {
  vi.useFakeTimers()
  api.mockReset()
  list.mockReset()
  vi.stubGlobal('window', { hermesDesktop: { api, notes: { list } } })
  $notesDirs.set({})
  setSearchQuery('')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('global search', () => {
  it('asks once after typing stops, and not for a single letter', async () => {
    serve({})
    setSearchQuery('н')
    await settle()
    expect(api).not.toHaveBeenCalled()

    setSearchQuery('на')
    setSearchQuery('налоги')
    await settle()

    const asked = api.mock.calls.map(([request]) => request.path as string).filter(path => path.startsWith(CARDS))
    expect(asked).toHaveLength(1)
    expect(new URL(`http://x${asked[0]}`).searchParams.get('q')).toBe('налоги')
  })

  it('shows each document once, with its pages, and how many are not read yet', async () => {
    const row = (path: string, page: null | number, section = '') => ({
      file: path.split('/').pop(),
      page,
      path,
      relevance: 0.5,
      section,
      snippet: `text ${page}`
    })

    serve({
      '/api/plugins/documents/search': () => ({
        installed: true,
        results: [row('/d/a.pdf', 7), row('/d/b.xlsx', null, 'Sheet 1'), row('/d/a.pdf', 2)],
        waiting: 3
      })
    })
    setSearchQuery('аренда')
    await settle()

    expect($search.get().sections.documents.hits).toMatchObject([
      { pages: [7, 2], snippet: 'text 7', title: 'a.pdf' },
      { pages: [], snippet: 'Sheet 1: text null', title: 'b.xlsx' }
    ])
    expect($search.get().documentsWaiting).toBe(3)
  })

  it('a failing source reports itself and leaves the others alone', async () => {
    serve({
      [CARDS]: () => ({ results: [card('Налоги')] }),
      [CHATS]: () => {
        throw new Error('boom')
      }
    })
    setSearchQuery('налоги')
    await settle()

    expect(titles('cards')).toEqual(['Налоги'])
    expect($search.get().sections.chats).toEqual({ error: 'boom', hits: [], loading: false })
  })

  it('drops an answer that arrives after the text changed', async () => {
    let late: (value: unknown) => void = () => undefined
    serve({
      [CARDS]: path =>
        path.includes('first') ? new Promise(resolve => (late = resolve)) : { results: [card('second')] }
    })
    setSearchQuery('first')
    await settle()
    setSearchQuery('second')
    await settle()
    late({ results: [card('first')] })
    await settle()

    expect(titles('cards')).toEqual(['second'])
  })

  it('searches each notes folder once, one row per note, and survives a missing folder', async () => {
    $notesDirs.set({ acme: '/n', away: '/gone', home: '/n' })
    serve({
      [NOTES]: (_path, body) => {
        if (body?.path === '/gone') {
          throw new Error('Folder not found')
        }

        return { results: [note('/n/a.md', 0.5, 'one'), note('/n/a.md', 0.9, 'two'), note('/n/b.md', 0.7)] }
      },
      [STATUS]: () => ({ installed: true })
    })
    setSearchQuery('запуск')
    await settle()

    const { hits } = $search.get().sections.notes
    expect(hits.map(hit => [hit.direction, (hit as NoteHit).path, hit.snippet])).toEqual([
      ['acme', '/n/a.md', 'two'],
      ['acme', '/n/b.md', '']
    ])
    expect(api.mock.calls.filter(([request]) => request.path === NOTES)).toHaveLength(2)
  })

  it('falls back to file names without the model and says so', async () => {
    $notesDirs.set({ acme: '/n' })
    list.mockResolvedValue({
      notes: ['Запуск.md', 'Отпуск.md'].map(name => ({ folder: '', mtimeMs: 0, name, path: `/n/${name}`, size: 1 }))
    })
    serve({ [STATUS]: () => ({ installed: false }) })
    setSearchQuery('запуск')
    await settle()

    expect(titles('notes')).toEqual(['Запуск.md'])
    expect($search.get().notesByNameOnly).toBe(true)
  })

  it('names a chat by its title, or by the match when it has none', async () => {
    const row = {
      model: null,
      profile: 'home',
      role: 'user',
      session_started: 1,
      snippet: 'про >>>налоги<<<',
      source: 'cli'
    }

    serve({
      [CHATS]: () => ({
        results: [
          { ...row, session_id: 's1', title: 'Финансы' },
          { ...row, session_id: 's2' }
        ]
      })
    })
    setSearchQuery('налоги')
    await settle()

    expect($search.get().sections.chats.hits.map(hit => [hit.title, hit.snippet])).toEqual([
      ['Финансы', 'про налоги'],
      ['про налоги', '']
    ])
  })
})
