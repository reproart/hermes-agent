import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { $lookup, closeLookup, lookUp } from '@/store/lookup'

import { onComposerInsertRequest } from './composer/focus'
import { LookupPanel } from './right-rail/lookup-panel'
import { SelectionBar } from './selection-bar'

const api = vi.fn()
const inserted = vi.fn()

let stop = () => {}

const hit = { text: 'Snippet', title: 'NVFP4 format', url: 'https://docs.example.org/nvfp4' }

beforeEach(() => {
  api.mockReset()
  inserted.mockReset()
  stop = onComposerInsertRequest(inserted)
  Range.prototype.getClientRects = () => [new DOMRect(100, 200, 50, 20)] as unknown as DOMRectList
  Object.assign(window, { hermesDesktop: { api, openExternal: vi.fn() } })
})

afterEach(() => {
  cleanup()
  closeLookup()
  stop()
  window.getSelection()?.removeAllRanges()
})

function select(element: Element) {
  window.getSelection()?.selectAllChildren(element)
  fireEvent.mouseUp(element)
}

describe('SelectionBar', () => {
  const page = (
    <>
      <div data-slot="aui_assistant-message-content">
        <p>Use NVFP4 here</p>
      </div>
      <p>Outside</p>
      <SelectionBar />
    </>
  )

  it('quotes words of an answer in the message, with room to write under them', async () => {
    render(page)
    select(screen.getByText('Use NVFP4 here'))
    fireEvent.click(await screen.findByRole('button', { name: 'Quote in your message' }))
    await waitFor(() =>
      expect(inserted).toHaveBeenCalledWith(expect.objectContaining({ room: true, text: '> Use NVFP4 here' }))
    )
    expect(screen.queryByRole('toolbar')).toBeNull()
  })

  it('looks the words up', async () => {
    render(page)
    select(screen.getByText('Use NVFP4 here'))
    fireEvent.click(await screen.findByRole('button', { name: 'Search the web' }))
    expect($lookup.get()?.query).toBe('Use NVFP4 here')
  })

  it('stays away from the rest of the window', async () => {
    render(page)
    select(screen.getByText('Outside'))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(screen.queryByRole('toolbar')).toBeNull()
  })
})

describe('LookupPanel', () => {
  const open = () =>
    render(
      <MemoryRouter>
        <LookupPanel />
      </MemoryRouter>
    )

  it('puts a link or the text of the page into the message', async () => {
    api.mockImplementation(async ({ path }) =>
      path.endsWith('/search') ? { results: [hit] } : { more: true, text: 'What the page says' }
    )
    void lookUp('NVFP4')
    open()
    fireEvent.click(await screen.findByText('Add link'))
    await waitFor(() => expect(inserted.mock.lastCall?.[0].text).toBe(`[NVFP4 format](${hit.url})`))
    fireEvent.click(screen.getByText('Add text'))
    await waitFor(() =>
      expect(inserted.mock.lastCall?.[0].text).toBe(`[NVFP4 format](${hit.url})\n\n> What the page says\n>\n> …`)
    )
  })

  it('adds the snippet when the page cannot be read', async () => {
    api.mockImplementation(async ({ path }) => {
      if (path.endsWith('/search')) {
        return { results: [hit] }
      }

      throw new Error('500')
    })
    void lookUp('NVFP4')
    open()
    fireEvent.click(await screen.findByText('Add text'))
    await waitFor(() => expect(inserted.mock.lastCall?.[0].text).toBe(`[NVFP4 format](${hit.url})\n\n> Snippet`))
  })

  it('shows the answer to the last words, whichever comes first', async () => {
    const answers: ((value: unknown) => void)[] = []
    api.mockImplementation(() => new Promise(resolve => answers.push(resolve)))
    void lookUp('slow')
    open()
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'fast' } })
    fireEvent.submit(screen.getByRole('textbox').closest('form')!)
    answers[1]({ results: [{ ...hit, title: 'Fast' }] })
    expect(await screen.findByText('Fast')).toBeTruthy()
    answers[0]({ results: [{ ...hit, title: 'Slow' }] })
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(screen.queryByText('Slow')).toBeNull()
  })

  it('does not search again on the way back to the chat', async () => {
    api.mockResolvedValue({ results: [hit] })
    void lookUp('NVFP4')
    const { unmount } = open()
    await screen.findByText('NVFP4 format')
    unmount()
    open()
    expect(screen.getByText('NVFP4 format')).toBeTruthy()
    expect(api).toHaveBeenCalledOnce()
  })

  it('says where to set the search up', async () => {
    api.mockRejectedValue(new Error('400: {"detail":{"code":"setup","message":"x"}}'))
    void lookUp('NVFP4')
    open()
    expect(await screen.findByText(/not set up yet/)).toBeTruthy()
  })
})
