import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const saveAnswerToNotes = vi.fn()
const notify = vi.fn()
const notifyError = vi.fn()
const reveal = vi.fn()

vi.mock('@/store/direction-notes', () => ({ saveAnswerToNotes: (...args: unknown[]) => saveAnswerToNotes(...args) }))
vi.mock('@/store/notifications', () => ({
  notify: (input: unknown) => notify(input),
  notifyError: (...a: unknown[]) => notifyError(...a)
}))
vi.mock('@/lib/haptics', () => ({ triggerHaptic: vi.fn() }))

beforeEach(() => {
  Object.assign(window, { hermesDesktop: { notes: { reveal } } })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

async function renderButton(text = '# Итог\n\nОтвет') {
  const { SaveToNotesButton } = await import('./save-to-notes-button')

  render(<SaveToNotesButton getMessageText={() => text} />)

  return screen.getByRole('button')
}

describe('SaveToNotesButton', () => {
  it('saves the answer for the active profile and offers to show the file', async () => {
    saveAnswerToNotes.mockResolvedValue({ dir: '/n', name: 'itog.md', path: '/n/itog.md' })
    fireEvent.click(await renderButton())

    await waitFor(() =>
      expect(saveAnswerToNotes).toHaveBeenCalledWith(
        'default',
        '# Итог\n\nОтвет',
        'Choose this direction’s notes folder',
        null
      )
    )
    await waitFor(() => expect(notify).toHaveBeenCalled())

    const toast = notify.mock.calls[0][0]

    expect(toast).toMatchObject({ kind: 'success', message: 'itog.md', title: 'Saved to notes' })
    toast.action.onClick()
    expect(reveal).toHaveBeenCalledWith('/n/itog.md')
  })

  it('says nothing when the user declines to choose a folder', async () => {
    saveAnswerToNotes.mockResolvedValue(null)
    fireEvent.click(await renderButton())

    await waitFor(() => expect(saveAnswerToNotes).toHaveBeenCalled())
    expect(notify).not.toHaveBeenCalled()
    expect(notifyError).not.toHaveBeenCalled()
  })

  it('reports a failed save', async () => {
    saveAnswerToNotes.mockRejectedValue(new Error('disk full'))
    fireEvent.click(await renderButton())

    await waitFor(() => expect(notifyError).toHaveBeenCalledWith(expect.any(Error), 'Could not save the note'))
  })

  it('does not save an empty answer', async () => {
    fireEvent.click(await renderButton('   '))

    expect(saveAnswerToNotes).not.toHaveBeenCalled()
  })
})
