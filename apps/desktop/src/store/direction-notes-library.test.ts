import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const setSemanticLibraryFolder = vi.fn()

vi.mock('@/hermes', () => ({ setSemanticLibraryFolder: (...args: unknown[]) => setSemanticLibraryFolder(...args) }))

beforeEach(() => {
  window.localStorage.clear()
  vi.resetModules()
  setSemanticLibraryFolder.mockResolvedValue({ folders: [] })
})

afterEach(() => {
  vi.clearAllMocks()
})

describe("notes folder and the agent's notes library", () => {
  it('registers a chosen folder once per session, however often Notes is opened', async () => {
    const { syncNotesLibrary } = await import('./direction-notes')

    await syncNotesLibrary('default', '/n/Docs')
    await syncNotesLibrary('default', '/n/Docs')

    expect(setSemanticLibraryFolder).toHaveBeenCalledTimes(1)
    expect(setSemanticLibraryFolder).toHaveBeenCalledWith('default', '/n/Docs', 'add')
  })

  it('setting a folder registers it; changing it swaps the old one out; removing drops it', async () => {
    const { setDirectionNotesDir } = await import('./direction-notes')

    setDirectionNotesDir('work', '/n/A')
    await vi.waitFor(() => expect(setSemanticLibraryFolder).toHaveBeenCalledWith('work', '/n/A', 'add'))

    setDirectionNotesDir('work', '/n/B')
    await vi.waitFor(() => expect(setSemanticLibraryFolder).toHaveBeenCalledWith('work', '/n/A', 'remove'))
    expect(setSemanticLibraryFolder).toHaveBeenCalledWith('work', '/n/B', 'add')

    setDirectionNotesDir('work', null)
    await vi.waitFor(() => expect(setSemanticLibraryFolder).toHaveBeenCalledWith('work', '/n/B', 'remove'))
  })

  it('a failing backend never breaks choosing a folder, and is retried on the next sync', async () => {
    const { $notesDirs, setDirectionNotesDir, syncNotesLibrary } = await import('./direction-notes')

    setSemanticLibraryFolder.mockRejectedValueOnce(new Error('offline'))
    setDirectionNotesDir('work', '/n/A')
    await vi.waitFor(() => expect(setSemanticLibraryFolder).toHaveBeenCalledTimes(1))

    expect(Object.values($notesDirs.get())).toContain('/n/A')

    await syncNotesLibrary('work', '/n/A')
    expect(setSemanticLibraryFolder).toHaveBeenCalledTimes(2)
  })
})
