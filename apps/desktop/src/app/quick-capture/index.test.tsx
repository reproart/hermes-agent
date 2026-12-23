import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { $notesDirs } from '@/store/direction-notes'
import { $captureDirection, $captureMode, $captureText } from '@/store/quick-capture'

import { QuickCapture } from '.'

const api = vi.fn()
const ask = vi.fn()
const create = vi.fn()
const hide = vi.fn()

const created = () => api.mock.calls.map(([request]) => request).filter(({ path }) => path.includes('/tasks'))

const type = (text: string) => {
  const input = screen.getByRole('textbox')

  fireEvent.change(input, { target: { value: text } })

  return input
}

beforeEach(() => {
  vi.clearAllMocks()
  api.mockImplementation(async ({ path }) =>
    path.startsWith('/api/profiles') ? { profiles: [{ name: 'default' }, { name: 'work' }] } : {}
  )
  ask.mockResolvedValue({ ok: true })
  create.mockResolvedValue({ name: 'a.md', path: '/notes/a.md' })
  window.hermesDesktop = {
    api,
    notes: { create, list: async () => ({ notes: [], truncated: false }) },
    quickCapture: { ask, hide }
  } as never
  $captureText.set('')
  $captureMode.set('card')
  $captureDirection.set('')
  $notesDirs.set({ default: '/notes' })
})

afterEach(cleanup)

describe('QuickCapture', () => {
  it('Enter makes a card: first line is the title, the rest the description', async () => {
    render(<QuickCapture />)
    fireEvent.keyDown(type('Оплатить налоги\nдо пятницы'), { key: 'Enter' })

    await waitFor(() => expect($captureText.get()).toBe(''))
    expect(created()).toHaveLength(1)
    expect(created()[0].body).toEqual({ body: 'до пятницы', title: 'Оплатить налоги' })
    await waitFor(() => expect(hide).toHaveBeenCalled())
  })

  it('Shift+Enter is a new line and an input method keeps its Enter', () => {
    render(<QuickCapture />)
    const input = type('текст')

    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    fireEvent.keyDown(input, { isComposing: true, key: 'Enter' })
    expect(created()).toHaveLength(0)
  })

  it('keeps the text and stays open when saving fails', async () => {
    api.mockRejectedValue(new Error('offline'))
    render(<QuickCapture />)
    fireEvent.keyDown(type('важная мысль'), { key: 'Enter' })

    expect((await screen.findByRole('alert')).textContent).toContain('offline')
    expect($captureText.get()).toBe('важная мысль')
    expect(hide).not.toHaveBeenCalled()
  })

  it('saves a note only where a folder is chosen', async () => {
    $captureMode.set('note')
    $captureDirection.set('work')
    render(<QuickCapture />)
    fireEvent.keyDown(type('идея'), { key: 'Enter' })
    expect(create).not.toHaveBeenCalled()
    expect(screen.getByText(/work.*Notes page/)).toBeTruthy()

    fireEvent.change(await screen.findByRole('combobox'), { target: { value: 'default' } })
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    await waitFor(() => expect(create).toHaveBeenCalledWith('/notes', 'ideya', 'идея', null))
  })

  it('hands a question to the main window with its direction', async () => {
    $captureMode.set('ask')
    $captureDirection.set('work')
    render(<QuickCapture />)
    fireEvent.keyDown(type('что нового?'), { key: 'Enter' })

    await waitFor(() => expect(ask).toHaveBeenCalledWith({ profile: 'work', text: 'что нового?' }))
    expect(created()).toHaveLength(0)
  })

  it('a direction that no longer exists falls back to the current one', async () => {
    $captureDirection.set('deleted')
    render(<QuickCapture />)

    expect(((await screen.findByRole('combobox')) as HTMLSelectElement).value).toBe('default')
  })

  it('Escape hides the window and keeps the draft', () => {
    render(<QuickCapture />)
    fireEvent.keyDown(type('черновик'), { key: 'Escape' })

    expect(hide).toHaveBeenCalled()
    expect($captureText.get()).toBe('черновик')
  })
})
