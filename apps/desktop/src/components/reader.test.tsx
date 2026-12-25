import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  $closeReader,
  $readerPage,
  $readerSize,
  offerToRead,
  readAnswer,
  readerTitle,
  toggleReader
} from '@/store/reader'
import { $messages } from '@/store/session'

import { Reader, ReaderPageOverlay } from './reader'

const press = (key: string, more = {}) => fireEvent.keyDown(document.body, { key, ...more })

beforeEach(() => {
  $readerSize.set(null)
  Element.prototype.scrollIntoView = vi.fn()
  // jsdom draws nothing, so it cannot say where a range is.
  Range.prototype.getBoundingClientRect = () => new DOMRect()
})

afterEach(() => {
  cleanup()
  $readerPage.set(null)
  $messages.set([])
})

describe('Reader', () => {
  it('Escape closes the search, then the contents, then the reader, and nothing below hears it', async () => {
    const onClose = vi.fn()
    const below = vi.fn()
    window.addEventListener('keydown', below)
    render(
      <Reader id="a" onClose={onClose} title="A">
        <h1>One</h1>
        <p>text and Text</p>
        <h2>Two</h2>
      </Reader>
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Contents' }))
    expect(screen.getByRole('navigation').textContent).toBe('OneTwo')
    press('f', { code: 'KeyF', ctrlKey: true })
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'text' } })
    expect((await screen.findByRole('status')).textContent).toBe('1 / 2')
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    expect(screen.getByRole('status').textContent).toBe('2 / 2')

    press('Escape')
    expect(screen.queryByRole('textbox')).toBeNull()
    press('Escape')
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    press('Escape')
    expect(onClose).toHaveBeenCalledOnce()
    press('r')
    expect(below).not.toHaveBeenCalled()
    window.removeEventListener('keydown', below)
  })

  it('turns to the neighbours with the arrows, but not while searching', () => {
    const onNext = vi.fn()
    const onPrev = vi.fn()
    render(
      <Reader id="a" onClose={vi.fn()} onNext={onNext} onPrev={onPrev} title="A">
        <p>text</p>
      </Reader>
    )
    press('ArrowRight')
    press('ArrowLeft')
    expect([onNext.mock.calls.length, onPrev.mock.calls.length]).toEqual([1, 1])
    fireEvent.click(screen.getByRole('button', { name: 'Search in the text' }))
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'ArrowRight' })
    expect(onNext).toHaveBeenCalledOnce()
  })

  it('turns the page down and up, and shows what else there is apart from the text', async () => {
    const scrollBy = vi.fn()
    Element.prototype.scrollBy = scrollBy
    render(
      <Reader footer={<h3>Similar notes</h3>} id="a" onClose={vi.fn()} title="A">
        <h1>One</h1>
      </Reader>
    )
    vi.spyOn(screen.getByRole('dialog').querySelector('[tabindex="-1"]')!, 'clientHeight', 'get').mockReturnValue(1000)
    press('ArrowDown')
    press('ArrowUp')
    expect(scrollBy.mock.calls.map(([to]) => to.top)).toEqual([900, -900])

    // Its headings are not those of the text.
    fireEvent.click(await screen.findByRole('button', { name: 'Contents' }))
    expect(screen.getByRole('navigation').textContent).toBe('One')
  })

  it('keeps a chosen size and gives it back to the window', () => {
    render(
      <Reader id="a" onClose={vi.fn()} title="A">
        <p>text</p>
      </Reader>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Larger text' }))
    expect($readerSize.get()).toBeGreaterThan(0)
    expect(localStorage.getItem('hermes.desktop.readerSize')).toBe(String($readerSize.get()))
    fireEvent.click(screen.getByRole('button', { name: 'Auto' }))
    expect($readerSize.get()).toBeNull()
  })

  it('starts the first text where the page was, and the next one at its top', () => {
    const at = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return new DOMRect(0, this.tagName === 'H2' ? 500 : 0)
    })

    const text = (id: string) => (
      <Reader id={id} onClose={vi.fn()} startAt={2} title="A">
        <h1>One</h1>
        <p>text</p>
        <h2>Two</h2>
      </Reader>
    )

    const { rerender } = render(text('a'))
    const scroller = screen.getByRole('dialog').querySelector<HTMLElement>('[tabindex="-1"]')
    expect(scroller?.scrollTop).toBe(500)
    rerender(text('b'))
    expect(scroller?.scrollTop).toBe(0)
    at.mockRestore()
  })

  it('holds the page below still only while it is open', () => {
    const page = document.createElement('div')
    page.id = 'root'
    document.body.append(page)

    const { unmount } = render(
      <Reader id="a" onClose={vi.fn()} title="A">
        <p>text</p>
      </Reader>
    )

    expect(page.hasAttribute('inert')).toBe(true)
    unmount()
    expect(page.hasAttribute('inert')).toBe(false)
    expect($closeReader.get()).toBeNull()
    page.remove()
  })
})

describe('what is opened', () => {
  it('an answer, under its heading, and the shortcut closes it', async () => {
    render(<ReaderPageOverlay />)
    act(() => readAnswer('Вот план.\n\n## **План** недели\n\nТекст'))
    expect(await screen.findByRole('dialog', { name: 'План недели' })).toBeTruthy()
    await waitFor(() => expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('План недели'))
    act(toggleReader)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('the shortcut opens the text on the screen, or else the last answer', () => {
    $messages.set([
      { id: '1', parts: [{ text: 'Старый', type: 'text' }], role: 'assistant' },
      { id: '2', parts: [{ text: 'Новый', type: 'text' }], role: 'assistant' },
      { id: '3', parts: [{ text: 'Вопрос', type: 'text' }], role: 'user' }
    ])
    const open = vi.fn()
    const withdraw = offerToRead(open)
    toggleReader()
    expect(open).toHaveBeenCalledOnce()
    expect($readerPage.get()).toBeNull()
    withdraw()
    toggleReader()
    expect($readerPage.get()?.text).toBe('Новый')
    expect(readerTitle('> *Первая* строка\nвторая')).toBe('Первая строка')
  })
})
