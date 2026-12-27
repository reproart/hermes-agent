import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { announceRestored, warnAboutBackups } from '@/store/backup'
import { $notifications } from '@/store/notifications'
import { $connection } from '@/store/session'
import type { BackupOverview } from '@/types/hermes'

import { BackupSettings } from './backup-settings'

const overview = (over: Partial<BackupOverview> = {}): BackupOverview => ({
  copies: [
    { created_at: 1_760_000_000, kind: 'hermes-auto', left_out: 0, notes: 12, path: '/b/auto.zip', size: 5_000_000 },
    { created_at: 1_750_000_000, kind: 'pre-update', notes: null, path: '/b/pre.zip', size: 4_000_000 }
  ],
  default_folder: '/home/.hermes/backups',
  folder: '',
  last_error: null,
  last_success_at: 1_760_000_000,
  note_folders: ['/notes'],
  overdue: false,
  running: false,
  weekly: true,
  ...over
})

let state: BackupOverview
const restore = vi.fn()

const api = vi.fn(async ({ body, method, path }: { body?: object; method?: string; path: string }) => {
  if (path.startsWith('/api/notes/copy')) {
    return { every_hours: 6, folders: ['/notes'], last_error: null, last_success_at: null, running: false, target: '' }
  }

  if (path.endsWith('/restore-notes')) {
    return { aside: 2, aside_folder: '/b/notes-1', restored: 1, unchanged: 9 }
  }

  if (path.endsWith('/run')) {
    state = { ...state, running: true }

    return { ok: true }
  }

  state = method === 'PUT' ? { ...state, ...body } : state

  return state
})

beforeEach(() => {
  state = overview()
  $notifications.set([])
  api.mockClear()
  restore.mockReset()
  window.hermesDesktop = { api, backup: { restore, reveal: vi.fn() }, selectPaths: async () => ['/disk'] } as never
})

afterEach(() => {
  cleanup()
  $connection.set(null)
})

const click = (name: RegExp | string, index = 0) => fireEvent.click(screen.getAllByRole('button', { name })[index])

it('warns that a copy on the same disk is not enough, until another folder is chosen', async () => {
  render(<BackupSettings />)
  await screen.findByText(/same disk/)
  click('Choose folder…')
  await screen.findByText('/disk')
  expect(screen.queryByText(/same disk/)).toBeNull()
  expect(screen.getByText(/API keys/)).toBeTruthy()
})

it('shows that a copy is being made and why the last one failed', async () => {
  state = overview({ last_error: { at: 1, code: 'folder', text: 'Folder not found: /x' } })
  render(<BackupSettings />)
  expect((await screen.findByRole('alert')).textContent).toMatch(/external disk/)

  click('Back up now')
  const busy = await screen.findByRole<HTMLButtonElement>('button', { name: 'Copying…' })
  expect(busy.disabled).toBe(true)
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
})

it('gives back notes without touching the rest, and says where older versions are', async () => {
  render(<BackupSettings />)
  await screen.findByText(/12 notes/)
  click('Restore…')
  click('Give back notes')

  await waitFor(() => expect($notifications.get()).toHaveLength(1))
  expect($notifications.get()[0]).toMatchObject({ title: '1 note is back' })
  $notifications.get()[0].action?.onClick()
  expect(window.hermesDesktop.backup.reveal).toHaveBeenCalledWith('/b/notes-1')
  expect(restore).not.toHaveBeenCalled()
})

it('offers no notes from a copy that has none, and keeps the reason of a failed restore on screen', async () => {
  restore.mockResolvedValue({ error: 'The gateway did not stop.', ok: false })
  render(<BackupSettings />)
  await screen.findByText(/12 notes/)
  click('Restore…', 1)
  expect(screen.queryByRole('button', { name: 'Give back notes' })).toBeNull()

  click('Restore all of Hermes')
  expect((await screen.findByRole('alert')).textContent).toBe('The gateway did not stop.')
  expect(restore).toHaveBeenCalledWith('/b/pre.zip')
})

it('says after the reload that the restore worked, once', () => {
  window.sessionStorage.setItem('hermes:backup:restored', '1')
  announceRestored()
  announceRestored()
  expect($notifications.get()).toHaveLength(1)
})

it('does not manage backups of another computer', async () => {
  $connection.set({ mode: 'remote' } as never)
  render(<BackupSettings />)
  expect(screen.getByText(/another computer/)).toBeTruthy()
  await warnAboutBackups(vi.fn())
  expect(api).not.toHaveBeenCalled()
})

it('interrupts about failing copies only when the last good one is old', async () => {
  state = overview({ overdue: true })
  const open = vi.fn()

  await warnAboutBackups(open)
  await warnAboutBackups(open)
  expect($notifications.get()).toHaveLength(1)
  $notifications.get()[0].action?.onClick()
  expect(open).toHaveBeenCalled()
})
