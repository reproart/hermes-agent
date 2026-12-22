import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { $direction } from '@/store/direction'
import { $newCard, beginNewCard } from '@/store/new-card'
import { $notifications } from '@/store/notifications'
import { $profiles } from '@/store/profile'

import { NewCardDialog } from './new-card-dialog'

const api = vi.fn()

const posted = () => api.mock.calls.map(c => c[0]).filter(c => c.method === 'POST' && c.path.includes('/tasks?'))

beforeEach(() => {
  api.mockReset().mockResolvedValue({ columns: [] })
  Object.assign(window, { hermesDesktop: { api } })
  $newCard.set(null)
  $notifications.set([])
  $direction.set({ cards: [], error: null, profile: '', status: 'idle' })
  $profiles.set([{ name: 'acme' }, { name: 'home' }] as never)
  render(
    <MemoryRouter>
      <NewCardDialog />
    </MemoryRouter>
  )
})

const open = async () => {
  beginNewCard('acme', { body: 'details', title: 'Ship it' })

  return screen.findByRole('textbox', { name: 'Title' })
}

describe('NewCardDialog', () => {
  it('creates the prefilled card for the user on Enter, then closes', async () => {
    fireEvent.submit(await open())

    await waitFor(() => expect($newCard.get()).toBeNull())
    expect(posted()).toEqual([
      { body: { body: 'details', title: 'Ship it' }, method: 'POST', path: '/api/plugins/kanban/tasks?board=acme' }
    ])
    expect($notifications.get()[0]).toMatchObject({ kind: 'success', message: 'Ship it' })
  })

  it('can go to another direction and to the agent', async () => {
    const title = await open()

    fireEvent.change(screen.getByRole('combobox', { name: 'Direction' }), { target: { value: 'home' } })
    fireEvent.click(screen.getByRole('button', { name: /hand it to the agent/ }))
    fireEvent.submit(title)

    await waitFor(() => expect(posted()).toHaveLength(1))
    expect(posted()[0]).toMatchObject({
      body: { assignee: 'home' },
      path: '/api/plugins/kanban/tasks?board=home'
    })
  })

  it('keeps the text when saving fails', async () => {
    const title = await open()

    api.mockRejectedValue(new Error('offline'))
    fireEvent.change(title, { target: { value: 'Edited' } })
    fireEvent.submit(title)

    expect(await screen.findByText(/offline/)).toBeTruthy()
    expect((title as HTMLInputElement).value).toBe('Edited')
  })
})
