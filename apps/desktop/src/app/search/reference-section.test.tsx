import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { $notifications, clearNotifications } from '@/store/notifications'

import { ReferenceSection } from './reference-section'

const api = vi.fn()
const selectPaths = vi.fn(async () => ['/z/new.zim'])

const wiki = {
  articles: 1200,
  date: '2026-11-01',
  id: 'wiki',
  missing: false,
  path: '/z/wiki.zim',
  search: true,
  size: 5_000_000,
  title: 'Wikipedia'
}

beforeEach(() => {
  clearNotifications()
  api.mockReset()
  api.mockImplementation(async ({ body }: { body?: { files: string[] } }) => ({
    books: (body?.files ?? [wiki.path]).map(path =>
      path === wiki.path ? wiki : { id: 'new', missing: false, path, search: false, size: 1 }
    )
  }))
  Object.assign(window, { hermesDesktop: { api, openExternal: vi.fn(), selectPaths } })
})

afterEach(cleanup)

describe('ReferenceSection', () => {
  it('lists books, adds one to them and removes one', async () => {
    render(<ReferenceSection />)
    expect(await screen.findByText(/1,200 articles · as of 2026-11-01/)).toBeTruthy()
    fireEvent.click(screen.getByText('Add a ZIM file…'))
    expect(await screen.findByText(/only titles are found/)).toBeTruthy()
    expect(api.mock.lastCall?.[0].body).toEqual({ files: ['/z/wiki.zim', '/z/new.zim'] })
    fireEvent.click(screen.getByLabelText('Remove Wikipedia'))
    await waitFor(() => expect(screen.queryByText('Wikipedia')).toBeNull())
    expect(api.mock.lastCall?.[0].body).toEqual({ files: ['/z/new.zim'] })
  })

  it('says in words why a file was refused, and keeps the list', async () => {
    render(<ReferenceSection />)
    await screen.findByText('Wikipedia')
    api.mockRejectedValueOnce(new Error('400: {"detail":{"code":"damaged","message":"x"}}'))
    fireEvent.click(screen.getByText('Add a ZIM file…'))
    await waitFor(() => expect(JSON.stringify($notifications.get())).toContain('not fully downloaded'))
    expect(screen.getByText('Wikipedia')).toBeTruthy()
  })
})
