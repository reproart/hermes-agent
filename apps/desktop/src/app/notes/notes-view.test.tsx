import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../hooks/use-refresh-hotkey', () => ({ useRefreshHotkey: () => undefined }))

afterEach(cleanup)

describe('NotesView', () => {
  it('shows that a slow folder is loading, not that it is empty', async () => {
    let finish: (value: unknown) => void = () => undefined
    const list = vi.fn(() => new Promise(resolve => (finish = resolve)))

    window.localStorage.setItem('hermes:direction:notes-dirs:v1', JSON.stringify({ default: '/cloud' }))
    Object.assign(window, { hermesDesktop: { api: vi.fn(async () => ({})), notes: { list } } })

    const { NotesView } = await import('./index')

    render(
      <MemoryRouter>
        <NotesView />
      </MemoryRouter>
    )

    expect(screen.getByRole('status', { name: 'Loading…' })).toBeTruthy()
    await waitFor(() => expect(list).toHaveBeenCalled())
    finish({ notes: [{ folder: '', mtimeMs: 1, name: 'plan.md', path: '/cloud/plan.md', size: 1, tags: [] }], truncated: false })

    expect(await screen.findByText('plan.md')).toBeTruthy()
    expect(screen.queryByRole('status', { name: 'Loading…' })).toBeNull()
  })
})
