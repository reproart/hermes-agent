import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type { HermesNoteFile } from '@/global'
import type { RelatedNotes } from '@/types/hermes'

import { NoteLinksPanel } from './note-links-panel'

const file: HermesNoteFile = { folder: '', mtimeMs: 1, name: 'a.md', path: '/n/a.md', size: 1, tags: [] }
const other = { file: 'b.md', path: '/n/b.md', title: 'Note B' }
const empty: RelatedNotes = { linked_from: [], links_to: [], missing: [], note: { ...other }, similar: null }
const write = vi.fn()
const onLinked = vi.fn()
const onOpen = vi.fn()

const show = (related: Partial<RelatedNotes>) =>
  render(
    <NoteLinksPanel
      file={file}
      notes={[file]}
      onCreate={async () => undefined}
      onLinked={onLinked}
      onOpen={onOpen}
      related={{ ...empty, ...related }}
    />
  )

beforeEach(() => {
  vi.clearAllMocks()
  window.hermesDesktop = {
    notes: { read: async () => ({ eol: 'crlf', mtimeMs: 5, text: 'Text' }), write }
  } as never
})

afterEach(cleanup)

it('takes no space when nothing is connected', () => {
  expect(show({ similar: [] }).container.childElementCount).toBe(0)
})

it('links a similar note at the end of the file, guarded by its modification time', async () => {
  write.mockResolvedValue({ ok: true })
  show({ similar: [other] })
  fireEvent.click(screen.getByRole('button', { name: 'Link' }))

  await waitFor(() => expect(onLinked).toHaveBeenCalled())
  expect(write).toHaveBeenCalledWith('/n/a.md', 'Text\n\n[[b]]\n', 5, 'crlf')
})

it('does not claim a link was added when the file changed meanwhile', async () => {
  write.mockResolvedValue({ conflict: true, ok: false })
  show({ similar: [other] })
  fireEvent.click(screen.getByRole('button', { name: 'Link' }))

  await waitFor(() => expect((screen.getByRole('button', { name: 'Link' }) as HTMLButtonElement).disabled).toBe(false))
  expect(write).toHaveBeenCalledTimes(1)
  expect(onLinked).not.toHaveBeenCalled()
})

it('opens a linking note', () => {
  show({ linked_from: [{ ...other, text: 'see [[a]]' }] })
  fireEvent.click(screen.getByText('Note B'))
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ path: '/n/b.md' }))
})
