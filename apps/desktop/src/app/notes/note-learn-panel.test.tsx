import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type { HermesNoteFile } from '@/global'

import { NoteLearnPanel } from './note-learn-panel'

const propose = vi.fn()

vi.mock('@/hermes', () => ({ proposeNoteQuestions: (input: unknown) => propose(input) }))

const TEXT = '# Страховка\n\nПродлевать до 15 марта. Стоимость 8 400 ₽.\n'

const file: HermesNoteFile = {
  folder: 'Дом',
  mtimeMs: 1,
  name: 'Страховка.md',
  path: '/n/Дом/Страховка.md',
  size: 1,
  tags: []
}

const learnRead = vi.fn()
const learnWrite = vi.fn()
const read = vi.fn()
const write = vi.fn()
const onTagged = vi.fn()

const show = (text = TEXT) =>
  render(<NoteLearnPanel file={file} onClose={() => undefined} onTagged={onTagged} text={text} />)

beforeEach(() => {
  vi.clearAllMocks()
  learnRead.mockResolvedValue({ questions: [] })
  learnWrite.mockResolvedValue({ count: 1, ok: true })
  read.mockResolvedValue({ eol: 'lf', mtimeMs: 7, text: TEXT })
  write.mockResolvedValue({ mtimeMs: 8, ok: true })
  window.hermesDesktop = { notes: { learnRead, learnWrite, read, write } } as never
})

afterEach(cleanup)

it('asks the model with the note, keeps the usable questions and saves them beside the note, tagging it', async () => {
  propose.mockResolvedValue({
    dropped: { 'key not in the note': 1 },
    model: 'muse',
    questions: [{ key: 'до 15 марта', question: 'Когда продлевать страховку квартиры?', style: 'implicit' }],
    truncated: false
  })
  show()
  await screen.findByText('No questions yet. Ask the model for some, or add your own.')
  fireEvent.click(screen.getByRole('button', { name: 'Suggest questions' }))

  await screen.findByDisplayValue('Когда продлевать страховку квартиры?')
  expect(propose).toHaveBeenCalledWith({ folder: 'Дом', text: TEXT, title: 'Страховка' })
  expect(screen.getByText(/1 suggested by muse; 1 left out/)).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Save 1' }))
  await waitFor(() => expect(onTagged).toHaveBeenCalled())
  expect(learnWrite).toHaveBeenCalledWith('/n/Дом/Страховка.md', [
    { key: 'до 15 марта', question: 'Когда продлевать страховку квартиры?', style: 'implicit' }
  ])
  expect(write).toHaveBeenCalledWith('/n/Дом/Страховка.md', `${TEXT}\n#learn\n`, 7, 'lf')
})

it('shows saved questions, flags an edit that breaks the rules, and leaves it out of the save', async () => {
  learnRead.mockResolvedValue({
    approved: '2026-12-27',
    questions: [
      { key: '8 400', question: 'Сколько стоит страховка?', style: 'explicit' },
      { key: 'до 15 марта', question: 'Когда продлевать страховку?', style: 'implicit' }
    ]
  })
  show(`${TEXT}#learn\n`)
  await screen.findByText('Approved on 2026-12-27.')
  expect(screen.getByText('Tagged #learn')).toBeTruthy()

  fireEvent.change(screen.getAllByLabelText('Answer, word for word from the note')[0], {
    target: { value: 'Росгосстрах' }
  })
  expect(screen.getByText('The answer must be the note’s own words.')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Save 1' }))
  await waitFor(() => expect(learnWrite).toHaveBeenCalled())
  expect(learnWrite.mock.calls[0][1]).toEqual([
    { key: 'до 15 марта', question: 'Когда продлевать страховку?', style: 'implicit' }
  ])
  expect(write).not.toHaveBeenCalled() // already tagged
})

it('says so when the note changed before the tag could be added', async () => {
  learnRead.mockResolvedValue({
    questions: [{ key: '8 400', question: 'Сколько стоит страховка?', style: 'explicit' }]
  })
  write.mockResolvedValue({ conflict: true, mtimeMs: 9, ok: false })
  show()
  fireEvent.click(await screen.findByRole('button', { name: 'Save 1' }))

  await screen.findByText(/the note changed meanwhile/)
  expect(onTagged).not.toHaveBeenCalled()
})
