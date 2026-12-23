import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const runNoteAiCommand = vi.fn()
const read = vi.fn()
const write = vi.fn()

vi.mock('@/hermes', () => ({ runNoteAiCommand: (input: unknown) => runNoteAiCommand(input) }))
vi.mock('@/store/notifications', () => ({ notify: vi.fn(), notifyError: vi.fn() }))

const file = { folder: '', mtimeMs: 1, name: 'claw.txt', path: '/n/claw.txt', size: 1, tags: [] }

beforeEach(() => {
  window.localStorage.clear()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    }
  )
  read.mockResolvedValue({ eol: 'lf', mtimeMs: 10, size: 20, text: 'teh quick fox #ai 42' })
  write.mockResolvedValue({ mtimeMs: 11, ok: true })
  Object.assign(window, { hermesDesktop: { notes: { read, write } } })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

async function open(onClose = vi.fn(), onSaved = vi.fn()) {
  const { NoteEditor } = await import('./note-editor')

  render(<NoteEditor file={file} onClose={onClose} onSaved={onSaved} />)
  await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('teh quick fox #ai 42'))

  return { onClose, onSaved }
}

const area = () => screen.getByRole('textbox') as HTMLTextAreaElement
const type = (value: string) => fireEvent.change(area(), { target: { value } })

describe('NoteEditor saving', () => {
  it('shows the unsaved mark, saves with the loaded mtime, and clears the mark', async () => {
    const { onSaved } = await open()

    expect(screen.queryByLabelText('Unsaved changes')).toBeNull()
    type('the quick fox #ai 42')
    expect(screen.getByLabelText('Unsaved changes')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(write).toHaveBeenCalledWith('/n/claw.txt', 'the quick fox #ai 42', 10, 'lf', []))
    await waitFor(() => expect(screen.queryByLabelText('Unsaved changes')).toBeNull())
    expect(onSaved).toHaveBeenCalled()
  })

  it('asks before overwriting a file that changed on disk, and does not write when declined', async () => {
    write.mockResolvedValueOnce({ conflict: true, mtimeMs: 99, ok: false })
    vi.mocked(window.confirm).mockReturnValueOnce(false)
    await open()

    type('changed')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(window.confirm).toHaveBeenCalled())
    expect(write).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText('Unsaved changes')).toBeTruthy()
  })

  it("overwrites after the user confirms the conflict, using the file's current mtime", async () => {
    write.mockResolvedValueOnce({ conflict: true, mtimeMs: 99, ok: false })
    await open()

    type('changed')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(write).toHaveBeenLastCalledWith('/n/claw.txt', 'changed', 99, 'lf', []))
  })

  it('asks before leaving with unsaved changes', async () => {
    vi.mocked(window.confirm).mockReturnValueOnce(false)
    const { onClose } = await open()

    type('edited')
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('shows why a note cannot be opened for editing', async () => {
    read.mockRejectedValueOnce(new Error('This note is too large to edit here (3000 KB).'))
    const { NoteEditor } = await import('./note-editor')

    render(<NoteEditor file={file} onClose={vi.fn()} onSaved={vi.fn()} />)

    expect(await screen.findByText(/too large to edit here/)).toBeTruthy()
  })
})

describe('NoteEditor AI commands', () => {
  it('auto-format shows a diff first and changes nothing until Accept', async () => {
    runNoteAiCommand.mockResolvedValue({ model: 'm-1', text: 'The quick fox #ai 42', truncated: false })
    await open()

    fireEvent.click(screen.getByRole('button', { name: 'Auto-format with AI' }))

    expect(await screen.findByText('Review the proposed changes')).toBeTruthy()
    expect(runNoteAiCommand).toHaveBeenCalledWith({
      command: 'autoformat',
      instruction: undefined,
      text: 'teh quick fox #ai 42'
    })
    expect(screen.getByText(/Model: m-1/)).toBeTruthy()
    expect(area().value).toBe('teh quick fox #ai 42')
    expect(area().readOnly).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Accept' }))

    await waitFor(() => expect(area().value).toBe('The quick fox #ai 42'))
    expect(screen.getByLabelText('Unsaved changes')).toBeTruthy()

    // The file is told whose edit that was, once.
    type('The quick fox #ai 42!')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(write).toHaveBeenCalledWith('/n/claw.txt', 'The quick fox #ai 42!', 10, 'lf', [
        { text: 'teh quick fox #ai 42', who: null },
        { text: 'The quick fox #ai 42', who: '&m-1' }
      ])
    )
    await waitFor(() => expect(screen.queryByLabelText('Unsaved changes')).toBeNull())
    type('more')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(write.mock.lastCall?.[4]).toEqual([]))
  })

  it('Reject leaves the text alone', async () => {
    runNoteAiCommand.mockResolvedValue({ model: 'm', text: 'something else', truncated: false })
    await open()

    fireEvent.click(screen.getByRole('button', { name: 'Auto-format with AI' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }))

    expect(area().value).toBe('teh quick fox #ai 42')
    expect(area().readOnly).toBe(false)
  })

  it('warns when the answer lost a tag or a number', async () => {
    runNoteAiCommand.mockResolvedValue({ model: 'm', text: 'The quick fox', truncated: false })
    await open()

    fireEvent.click(screen.getByRole('button', { name: 'Auto-format with AI' }))

    expect(await screen.findByText(/Tags missing: #ai/)).toBeTruthy()
    expect(screen.getByText(/Numbers missing: 42/)).toBeTruthy()
  })

  it('works on the selection only when there is one', async () => {
    runNoteAiCommand.mockResolvedValue({ model: 'm', text: 'the', truncated: false })
    await open()

    area().setSelectionRange(0, 3)
    fireEvent.click(screen.getByRole('button', { name: 'Auto-format with AI' }))

    expect(await screen.findByText(/Applies to the selection/)).toBeTruthy()
    expect(runNoteAiCommand).toHaveBeenCalledWith(expect.objectContaining({ text: 'teh' }))

    fireEvent.click(screen.getByRole('button', { name: 'Accept' }))
    await waitFor(() => expect(area().value).toBe('the quick fox #ai 42'))
  })

  it('reports a failed request and lets the user dismiss it', async () => {
    runNoteAiCommand.mockRejectedValue(new Error('no provider'))
    await open()

    fireEvent.click(screen.getByRole('button', { name: 'Auto-format with AI' }))

    expect(await screen.findByText(/no provider/)).toBeTruthy()
    const dismiss = screen.getAllByRole('button', { name: 'Done' }).at(-1) as HTMLElement

    fireEvent.click(dismiss)
    expect(area().readOnly).toBe(false)
  })

  it('Stop abandons a running request without changing the text', async () => {
    let finish: (value: unknown) => void = () => undefined

    runNoteAiCommand.mockImplementation(() => new Promise(resolve => (finish = resolve)))
    await open()

    fireEvent.click(screen.getByRole('button', { name: 'Auto-format with AI' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Stop' }))
    finish({ model: 'm', text: 'late answer', truncated: false })

    await waitFor(() => expect(screen.queryByText('Review the proposed changes')).toBeNull())
    expect(area().value).toBe('teh quick fox #ai 42')
  })
})

describe('NoteEditor toolbar', () => {
  it('formats the selection through the same undoable path', async () => {
    await open()

    area().setSelectionRange(4, 9)
    fireEvent.click(screen.getByRole('button', { name: 'Bold' }))

    await waitFor(() => expect(area().value).toBe('teh **quick** fox #ai 42'))
  })
})
