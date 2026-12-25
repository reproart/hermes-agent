import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { FeedInfo, FeedItem } from '@/lib/feeds'

const api = vi.fn()
const openExternal = vi.fn()
const saveAnswerToNotes = vi.fn()
const askAboutFeedItem = vi.fn()

vi.mock('@/store/direction-notes', () => ({
  saveAnswerToNotes: (...args: unknown[]) => saveAnswerToNotes(...args)
}))
vi.mock('@/components/chat/ask-about-feed-item', () => ({
  askAboutFeedItem: (...args: unknown[]) => askAboutFeedItem(...args)
}))
vi.mock('../hooks/use-refresh-hotkey', () => ({ useRefreshHotkey: () => undefined }))

const feed: FeedInfo = {
  error: '',
  error_count: 0,
  group_name: 'News',
  id: 1,
  item_count: 2,
  last_checked: null,
  last_ok: null,
  pending: 0,
  site_url: '',
  title: 'Blog',
  unread: 2,
  url: 'https://ex.com/feed'
}

const item = (id: number, over: Partial<FeedItem> = {}): FeedItem => ({
  author: '',
  feed_id: 1,
  feed_title: 'Blog',
  group_name: 'News',
  id,
  published: 1_766_400_000,
  read: false,
  summary: `Summary ${id}`,
  title: `Item ${id}`,
  url: `https://ex.com/${id}`,
  ...over
})

let interests = { active: false, model_installed: false, text: '' }

function serve(feeds: FeedInfo[], items: FeedItem[]) {
  api.mockImplementation(async ({ path, method }: { method?: string; path: string }) => {
    if (path.startsWith('/api/plugins/feeds/feeds?')) {
      return { feeds }
    }

    if (path.startsWith('/api/plugins/feeds/items?')) {
      return { items }
    }

    if (path.startsWith('/api/plugins/feeds/interests')) {
      return method === 'PUT' ? { active: true, model_installed: true, text: 'rust' } : interests
    }

    const single = path.match(/\/items\/(\d+)\?/)

    if (single && (!method || method === 'GET')) {
      return { item: { ...items.find(i => i.id === Number(single[1])), content: 'Full text of the item', read: true } }
    }

    return {}
  })
}

async function renderView() {
  vi.resetModules()
  const { FeedsView } = await import('./index')

  render(
    <MemoryRouter>
      <FeedsView />
    </MemoryRouter>
  )
}

beforeEach(() => {
  interests = { active: false, model_installed: false, text: '' }
  window.localStorage.clear()
  Object.assign(window, { hermesDesktop: { api, notes: { reveal: vi.fn() }, openExternal } })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('FeedsView', () => {
  it('invites to add a feed when the list is empty', async () => {
    serve([], [])
    await renderView()

    expect(await screen.findByText(/No feeds yet/)).toBeTruthy()
  })

  it('lists unread items of the profile and opens one in full (marking it read)', async () => {
    serve([feed], [item(1), item(2)])
    await renderView()

    fireEvent.click(await screen.findByText('Item 1'))

    expect(await screen.findByText('Full text of the item')).toBeTruthy()
    expect(api.mock.calls.some(([req]) => req.path === '/api/plugins/feeds/items/1?profile=default')).toBe(true)
  })

  it('opens an item in the reader and turns to the next one there', async () => {
    serve([feed], [item(1), item(2)])
    await renderView()

    fireEvent.click(await screen.findByText('Item 1'))
    await screen.findByText('Full text of the item')
    fireEvent.click(screen.getByRole('button', { name: 'Read' }))

    expect((await screen.findByRole('dialog', { name: 'Item 1' })).textContent).toContain('Full text of the item')
    fireEvent.keyDown(document.body, { key: 'ArrowRight' })
    expect(await screen.findByRole('dialog', { name: 'Item 2' })).toBeTruthy()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // Escape closed the reader only.
    expect(screen.getByRole('heading', { name: 'Item 2' })).toBeTruthy()
  })

  it('filters the loaded items by what is typed', async () => {
    serve([feed], [item(1, { title: 'Rust released' }), item(2, { title: 'Cooking borscht' })])
    await renderView()
    await screen.findByText('Rust released')

    fireEvent.change(screen.getByPlaceholderText('Search items…'), { target: { value: 'borscht' } })

    await waitFor(() => expect(screen.queryByText('Rust released')).toBeNull())
    expect(screen.getByText('Cooking borscht')).toBeTruthy()
  })

  it('says so when nothing is unread', async () => {
    serve([{ ...feed, unread: 0 }], [])
    await renderView()

    expect(await screen.findByText('Nothing unread.')).toBeTruthy()
  })

  it('saves the open item as a Markdown note and opens its link', async () => {
    saveAnswerToNotes.mockResolvedValue({ dir: '/n', name: 'item-1.md', path: '/n/item-1.md' })
    serve([feed], [item(1)])
    await renderView()

    fireEvent.click(await screen.findByText('Item 1'))
    await screen.findByText('Full text of the item')
    fireEvent.click(screen.getByRole('button', { name: 'Save to notes' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open link' }))

    await waitFor(() => expect(saveAnswerToNotes).toHaveBeenCalled())

    const [profile, markdown] = saveAnswerToNotes.mock.calls[0]

    expect(profile).toBe('default')
    expect(markdown).toContain('# Item 1')
    expect(markdown).toContain('Full text of the item')
    expect(openExternal).toHaveBeenCalledWith('https://ex.com/1')
  })

  it('shows the add form and reports the server error under it', async () => {
    serve([], [])
    await renderView()
    await screen.findByText(/No feeds yet/)
    fireEvent.click(screen.getByText('Add feed'))

    api.mockImplementation(async ({ method }: { method?: string }) => {
      if (method === 'POST') {
        throw new Error('HTTP 404 Not Found')
      }

      return { feeds: [], items: [] }
    })
    fireEvent.change(screen.getByLabelText('Feed or site address'), { target: { value: 'nowhere.example' } })
    fireEvent.click(screen.getByText('Add'))

    expect(await screen.findByText('HTTP 404 Not Found')).toBeTruthy()
  })

  it('offers the For you sort only when ranking can work', async () => {
    serve([feed], [item(1)])
    await renderView()
    await screen.findByText('Item 1')
    expect(screen.queryByText('For you')).toBeNull()

    cleanup()
    interests = { active: true, model_installed: true, text: 'rust' }
    serve([feed], [item(1)])
    await renderView()
    fireEvent.click(await screen.findByText('For you'))

    await waitFor(() => expect(api.mock.calls.some(([req]) => String(req.path).includes('sort=relevance'))).toBe(true))
  })

  it('edits and saves the interests from the manage panel, warning when the model is missing', async () => {
    interests = { active: false, model_installed: false, text: 'rust' }
    serve([feed], [item(1)])
    await renderView()
    await screen.findByText('Item 1')
    fireEvent.click(screen.getByLabelText('Manage feeds'))

    expect(await screen.findByText(/needs the local search model/)).toBeTruthy()

    fireEvent.change(screen.getByLabelText('My interests'), { target: { value: 'rust\nborscht' } })
    fireEvent.click(screen.getByText('Save interests'))

    await waitFor(() =>
      expect(api.mock.calls.some(([req]) => req.method === 'PUT' && req.body?.text === 'rust\nborscht')).toBe(true)
    )
  })

  it('says the full text is loading until the server answers, then shows it', async () => {
    let finish: (value: unknown) => void = () => undefined

    serve([feed], [item(1)])

    const base = api.getMockImplementation()!

    api.mockImplementation(async (req: { method?: string; path: string }) =>
      /\/items\/1\?/.test(req.path) ? new Promise(resolve => (finish = resolve)) : base(req)
    )
    await renderView()
    fireEvent.click(await screen.findByText('Item 1'))

    expect(await screen.findByText('Loading the full text…')).toBeTruthy()
    finish({ item: { ...item(1), content: 'The whole article text', read: true } })
    expect(await screen.findByText('The whole article text')).toBeTruthy()
    expect(screen.queryByText('Loading the full text…')).toBeNull()
  })

  it('stops saying loading when opening the item fails', async () => {
    serve([feed], [item(1)])

    const base = api.getMockImplementation()!

    api.mockImplementation(async (req: { method?: string; path: string }) => {
      if (/\/items\/1\?/.test(req.path)) {
        throw new Error('timeout')
      }

      return base(req)
    })
    await renderView()
    fireEvent.click(await screen.findByText('Item 1'))

    await waitFor(() => expect(screen.queryByText('Loading the full text…')).toBeNull())
    expect(screen.getAllByText('Summary 1').length).toBeGreaterThan(0)
  })

  it('asks the agent about the open item: new chat in this profile with the question and the item', async () => {
    serve([feed], [item(1)])
    await renderView()
    fireEvent.click(await screen.findByText('Item 1'))
    await screen.findByText('Full text of the item')
    fireEvent.click(screen.getByRole('button', { name: 'Ask the agent' }))

    expect(askAboutFeedItem).toHaveBeenCalledTimes(1)

    const [asked, profile, question] = askAboutFeedItem.mock.calls[0]

    expect(asked.id).toBe(1)
    expect(profile).toBe('default')
    expect(question).toMatch(/what matters/)
  })

  it('moves through the list with the arrow keys; the preview follows once the key rests', async () => {
    serve([feed], [item(1), item(2), item(3)])
    await renderView()
    await screen.findByText('Item 1')

    fireEvent.keyDown(window, { key: 'ArrowDown' })
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    fireEvent.keyDown(window, { key: 'ArrowDown' }) // past the end: stays on the last item

    expect(await screen.findByText('Full text of the item')).toBeTruthy()

    const opened = api.mock.calls.map(([req]) => req.path).filter(path => /\/items\/\d+\?/.test(path))

    expect(opened).toEqual(['/api/plugins/feeds/items/3?profile=default']) // only the item it stopped on

    fireEvent.keyDown(window, { key: 'ArrowUp' })

    await waitFor(() =>
      expect(api.mock.calls.some(([req]) => req.path === '/api/plugins/feeds/items/2?profile=default')).toBe(true)
    )
  })

  it('leaves the arrow keys alone while typing in a field', async () => {
    serve([feed], [item(1), item(2)])
    await renderView()
    await screen.findByText('Item 1')

    fireEvent.keyDown(screen.getByPlaceholderText('Search items…'), { key: 'ArrowDown' })
    await new Promise(resolve => setTimeout(resolve, 300))

    expect(api.mock.calls.some(([req]) => /\/items\/\d+\?/.test(req.path))).toBe(false)
  })
})
