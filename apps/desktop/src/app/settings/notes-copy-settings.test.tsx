import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type { NotesCopyOverview } from '@/types/hermes'

import { NotesCopySettings } from './notes-copy-settings'

const get = vi.fn()
const save = vi.fn()
const start = vi.fn()

vi.mock('@/hermes', () => ({
  getNotesCopy: () => get(),
  saveNotesCopy: (body: unknown) => save(body),
  startNotesCopy: () => start()
}))

const off: NotesCopyOverview = {
  every_hours: 6,
  folders: ['/Users/a/Notes'],
  last_error: null,
  last_success_at: null,
  running: false,
  target: ''
}

beforeEach(() => {
  vi.clearAllMocks()
  start.mockResolvedValue({ ok: true })
})

afterEach(cleanup)

it('is off until a target is saved; then it can copy now', async () => {
  get.mockResolvedValue(off)
  save.mockImplementation(async (body: Partial<NotesCopyOverview>) => ({ ...off, ...body }))
  render(<NotesCopySettings />)

  expect(await screen.findByText('Set where to copy first.')).toBeTruthy()
  expect((screen.getByRole('button', { name: 'Update the copy now' }) as HTMLButtonElement).disabled).toBe(true)

  fireEvent.change(screen.getByLabelText('Where to'), { target: { value: 'andrew@spark:lib' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(save).toHaveBeenCalledWith({ target: 'andrew@spark:lib' }))
  await waitFor(() =>
    expect((screen.getByRole('button', { name: 'Update the copy now' }) as HTMLButtonElement).disabled).toBe(false)
  )

  fireEvent.click(screen.getByRole('button', { name: '12 hours' }))
  await waitFor(() => expect(save).toHaveBeenCalledWith({ every_hours: 12 }))
})

it('explains a failed copy in words the user can act on', async () => {
  get.mockResolvedValue({
    ...off,
    last_error: { at: 1_800_000_000, code: 'ssh', text: 'Permission denied (publickey)' },
    target: 'andrew@spark:lib'
  })
  render(<NotesCopySettings />)

  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(screen.getByRole('alert').textContent).toContain('ssh-copy-id')
})
