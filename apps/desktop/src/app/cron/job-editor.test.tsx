import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type { CronJob } from '@/types/hermes'

import { CronEditorDialog } from './job-editor'

beforeEach(() => {
  // Radix menus use browser features jsdom does not have.
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn(() => false)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    }
  )
  window.hermesDesktop = {
    api: vi.fn(async () => ({ folder: '/h/scripts', scripts: ['sort.py'] })),
    selectPaths: async () => ['/u/in box']
  } as never
})

afterEach(cleanup)

const save = vi.fn(async () => undefined)

const job = (over: Partial<CronJob>): CronJob => ({ deliver: 'local', enabled: true, id: 'j', name: 'Bills', ...over })

const files = job({
  prompt: 'Say what it is',
  schedule: { deep: false, folder: '/u/in box', kind: 'event', on: 'file', pattern: '*.pdf' }
})

const edit = (edited: CronJob) => {
  save.mockClear()
  render(<CronEditorDialog editor={{ job: edited, mode: 'edit' }} onClose={vi.fn()} onSave={save} />)
}

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

it('creates an automation for new files', async () => {
  save.mockClear()
  render(<CronEditorDialog editor={{ mode: 'create' }} onClose={vi.fn()} onSave={save} />)
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'When' }), { key: 'Enter' })
  fireEvent.keyDown(await screen.findByRole('option', { name: 'New file in a folder' }), { key: 'Enter' })

  press('Create cron')
  expect((await screen.findByRole('alert')).textContent).toBe('Choose a folder.')

  press('Choose…')
  await waitFor(() => expect(screen.getByLabelText<HTMLInputElement>('Folder').value).toBe('/u/in box'))
  fireEvent.change(screen.getByLabelText('File types'), { target: { value: 'pdf, docx' } })
  fireEvent.change(screen.getByLabelText('Prompt'), { target: { value: 'Say what it is' } })
  press('Create cron')

  await waitFor(() => expect(save).toHaveBeenCalled())
  expect(save).toHaveBeenCalledWith({
    all_tools: false,
    deliver: 'local',
    name: '',
    no_agent: false,
    notice: null,
    prompt: 'Say what it is',
    schedule: 'on file /u/in box/*.{pdf,docx}'
  })
})

it('names a notification after its event', async () => {
  edit({ ...files, name: '' })
  press('Notification')
  press('Save changes')
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ name: 'New file in in box: pdf' })))
})

it('turns an agent job into a plain notification, which needs no text', async () => {
  edit(files)
  expect(screen.getByLabelText<HTMLInputElement>('File types').value).toBe('pdf')
  press('Notification')
  expect(screen.queryByLabelText('Prompt')).toBeNull()
  press('Save changes')
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ no_agent: false, notice: '' })))
})

it('keeps the settings of a scheduled job it does not show', async () => {
  edit(job({ prompt: 'Brief', schedule: { expr: '0 9 * * *', kind: 'cron' }, script: 'collect.py' }))
  press('Save changes')
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({ deliver: 'local', name: 'Bills', prompt: 'Brief', schedule: '0 9 * * *' })
  )
})

it('no longer runs the script once the agent takes over', async () => {
  edit({ ...files, no_agent: true, prompt: '', script: 'sort.py' })
  press('Agent')
  fireEvent.change(screen.getByLabelText('Prompt'), { target: { value: 'Sort it' } })
  press('Save changes')
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ no_agent: false, script: null })))
})

it('says in plain words why an event cannot be watched', async () => {
  edit(files)
  save.mockRejectedValueOnce(new Error('400: {"detail":{"code":"folder","message":"Folder not found: /u"}}'))
  press('Save changes')
  expect((await screen.findByRole('alert')).textContent).toMatch(/cannot be opened/)
})
