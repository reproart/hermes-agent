import { beforeEach, describe, expect, it, vi } from 'vitest'

const create = vi.fn()
const list = vi.fn()
const selectPaths = vi.fn()

vi.mock('@/hermes', () => ({ setSemanticLibraryFolder: vi.fn().mockResolvedValue({ folders: [] }) }))

beforeEach(() => {
  window.localStorage.clear()
  vi.resetModules()
  create
    .mockReset()
    .mockImplementation(async (_dir: string, stem: string) => ({ name: `${stem}.md`, ok: true, path: `/n/${stem}.md` }))
  list.mockReset().mockResolvedValue({ notes: [], truncated: false })
  selectPaths.mockReset()
  Object.assign(window, { hermesDesktop: { notes: { create, list }, selectPaths } })
})

describe('saveAnswerToNotes', () => {
  it("saves into the direction's notes folder with a Latin name made from the text", async () => {
    window.localStorage.setItem('hermes:direction:notes-dirs:v1', JSON.stringify({ embs: '/n' }))
    const { saveAnswerToNotes } = await import('./direction-notes')

    const saved = await saveAnswerToNotes('embs', '# Итог недели\n\nТекст ответа', 'Choose')

    expect(create).toHaveBeenCalledWith('/n', 'itog-nedeli', '# Итог недели\n\nТекст ответа', null)
    expect(saved).toEqual({ dir: '/n', name: 'itog-nedeli.md', path: '/n/itog-nedeli.md' })
    expect(selectPaths).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(list).toHaveBeenCalledWith('/n')) // the notes list refreshes
  })

  it('asks for a folder first when none is chosen, and uses it', async () => {
    selectPaths.mockResolvedValue(['/chosen'])
    const { saveAnswerToNotes } = await import('./direction-notes')

    const saved = await saveAnswerToNotes('default', 'Hello world', 'Choose a folder')

    expect(selectPaths).toHaveBeenCalledWith({ directories: true, title: 'Choose a folder' })
    expect(create).toHaveBeenCalledWith('/chosen', 'hello-world', 'Hello world', null)
    expect(saved?.dir).toBe('/chosen')
  })

  it('does nothing when the user declines to choose a folder', async () => {
    selectPaths.mockResolvedValue([])
    const { saveAnswerToNotes } = await import('./direction-notes')

    expect(await saveAnswerToNotes('default', 'Hello', 'Choose')).toBeNull()
    expect(create).not.toHaveBeenCalled()
  })

  it('lets a write failure through so the UI can report it', async () => {
    window.localStorage.setItem('hermes:direction:notes-dirs:v1', JSON.stringify({ default: '/n' }))
    create.mockRejectedValue(new Error('read-only volume'))
    const { saveAnswerToNotes } = await import('./direction-notes')

    await expect(saveAnswerToNotes('default', 'Hello', 'Choose')).rejects.toThrow('read-only volume')
  })
})
