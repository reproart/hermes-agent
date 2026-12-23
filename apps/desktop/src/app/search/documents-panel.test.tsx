import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { $documents } from '@/store/documents'
import { $notifications } from '@/store/notifications'
import type { DocumentsStatus } from '@/types/hermes'

import { DocumentsPanel } from './documents-panel'

const base: DocumentsStatus = {
  cloud: 0,
  empty: 0,
  folders: [{ missing: false, path: '/u/Contracts' }],
  installed: true,
  note_folders: ['/u/Notes'],
  pdf_error: null,
  problems: [],
  ready: 12,
  running: false,
  waiting: 0
}

let status: DocumentsStatus
let refuse: null | string

const api = vi.fn(async ({ body, method, path }: { body?: { folders: string[] }; method?: string; path: string }) => {
  if (path.includes('semantic-search')) {
    return { error: null, installed: true, installing: false, progress: null }
  }

  if (method === 'PUT') {
    if (refuse) {
      throw new Error(`400: {"detail":{"code":"${refuse}","message":"x"}}`)
    }

    status = { ...status, folders: body!.folders.map(folder => ({ missing: false, path: folder })) }
  }

  return status
})

beforeEach(() => {
  status = base
  refuse = null
  api.mockClear()
  $documents.set(null)
  $notifications.set([])
  window.hermesDesktop = { api, selectPaths: async () => ['/u/Bills', '/u/Contracts'] } as never
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('adds and removes folders, each once', async () => {
  render(<DocumentsPanel />)
  await screen.findByText('/u/Contracts')
  expect(screen.getByText('/u/Notes')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Add folders…' }))
  await screen.findByText('/u/Bills')
  expect(status.folders.map(folder => folder.path)).toEqual(['/u/Contracts', '/u/Bills'])

  fireEvent.click(screen.getByRole('button', { name: 'Remove /u/Contracts' }))
  await waitFor(() => expect(screen.queryByText('/u/Contracts')).toBeNull())
})

it('follows the reading until it is done', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  status = { ...base, ready: 3, running: true, waiting: 9 }
  render(<DocumentsPanel />)
  expect((await screen.findByRole('status')).textContent).toMatch(/3 done, 9 to go/)

  status = base
  await act(() => vi.advanceTimersByTimeAsync(2_000))
  expect(screen.getByRole('status').textContent).toMatch(/12 documents are searchable/)

  api.mockClear()
  await act(() => vi.advanceTimersByTimeAsync(5_000))
  expect(api).not.toHaveBeenCalled()
})

it('says what is not searchable and why', async () => {
  status = {
    ...base,
    cloud: 2,
    empty: 1,
    folders: [{ missing: true, path: '/Volumes/Disk' }],
    pdf_error: 'offline',
    problems: [{ error: 'PDF is protected with a password', path: '/u/a.pdf', state: 'failed' }]
  }
  render(<DocumentsPanel />)
  await screen.findByText(/external disk/)

  for (const text of [/2 only in the cloud/, /1 without text/, /PDF files are waiting/, /protected with a password/]) {
    expect(screen.getByText(text)).toBeTruthy()
  }
})

it('explains a refused folder and keeps the list', async () => {
  refuse = 'broad'
  render(<DocumentsPanel />)
  await screen.findByText('/u/Contracts')
  fireEvent.click(screen.getByRole('button', { name: 'Add folders…' }))
  await waitFor(() => expect($notifications.get()[0]?.message).toMatch(/holds much more than documents/))
  expect(screen.getByText('/u/Contracts')).toBeTruthy()
})
