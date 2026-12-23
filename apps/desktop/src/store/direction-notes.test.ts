import { beforeEach, describe, expect, it, vi } from 'vitest'

const store: Record<string, string> = {}
const list = vi.fn()
const selectPaths = vi.fn()

beforeEach(() => {
  vi.resetModules()

  for (const k of Object.keys(store)) {delete store[k]}
  list.mockReset()
  selectPaths.mockReset()
  ;(globalThis as unknown as { window: unknown }).window = {
    hermesDesktop: { notes: { list }, selectPaths },
    localStorage: {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => void (store[k] = v)
    }
  }
})

const load = () => import('./direction-notes')

describe('notes folder per direction', () => {
  it('is per direction and per device, and persists', async () => {
    const m = await load()

    expect(m.directionNotesDir('acme')).toBeNull()
    m.setDirectionNotesDir('Acme', '/Users/me/iCloud/Hermes/acme')
    expect(m.directionNotesDir('acme')).toBe('/Users/me/iCloud/Hermes/acme')
    expect(m.directionNotesDir('home')).toBeNull()
    expect(JSON.parse(store['hermes:direction:notes-dirs:v1'])).toEqual({ acme: '/Users/me/iCloud/Hermes/acme' })

    // A fresh load (app restart) sees it again.
    vi.resetModules()
    expect((await load()).directionNotesDir('acme')).toBe('/Users/me/iCloud/Hermes/acme')

    const again = await load()

    again.setDirectionNotesDir('acme', null)
    expect(again.directionNotesDir('acme')).toBeNull()
  })

  it('survives garbage in storage', async () => {
    store['hermes:direction:notes-dirs:v1'] = '[1,2'
    expect((await load()).directionNotesDir('acme')).toBeNull()
    store['hermes:direction:notes-dirs:v1'] = '["x"]'
    vi.resetModules()
    expect((await load()).directionNotesDir('acme')).toBeNull()
  })
})

describe('loading the folder', () => {
  it('lists the files of the direction folder', async () => {
    const m = await load()

    m.setDirectionNotesDir('acme', '/notes')
    list.mockResolvedValue({ notes: [{ mtimeMs: 1, name: 'a.md', path: '/notes/a.md', size: 3 }], truncated: false })
    await m.loadNotes('acme')

    expect(list).toHaveBeenCalledWith('/notes')
    expect(m.$notes.get()).toMatchObject({ dir: '/notes', status: 'ready', truncated: false })
    expect(m.$notes.get().notes.map(n => n.name)).toEqual(['a.md'])
  })

  it('does nothing without a folder, and reports a read error instead of throwing', async () => {
    const m = await load()

    await m.loadNotes('acme')
    expect(list).not.toHaveBeenCalled()
    expect(m.$notes.get().status).toBe('idle')

    m.setDirectionNotesDir('acme', '/gone')
    list.mockResolvedValue({ error: 'ENOENT', notes: [], truncated: false })
    await m.loadNotes('acme')
    expect(m.$notes.get()).toMatchObject({ error: 'ENOENT', status: 'error' })

    list.mockRejectedValue(new Error('ipc down'))
    await m.loadNotes('acme')
    expect(m.$notes.get()).toMatchObject({ error: 'ipc down', status: 'error' })
  })

  it('never shows another folder’s files while loading, but keeps the list during a refresh', async () => {
    const m = await load()
    const slow = () => new Promise(() => undefined)

    m.setDirectionNotesDir('acme', '/notes')
    m.setDirectionNotesDir('home', '/cloud')
    list.mockResolvedValueOnce({ notes: [{ mtimeMs: 1, name: 'a.md', path: '/notes/a.md', size: 3 }], truncated: false })
    await m.loadNotes('acme')

    list.mockImplementation(slow)
    void m.loadNotes('acme')
    expect(m.$notes.get()).toMatchObject({ notes: [{ name: 'a.md' }], status: 'ready' })

    void m.loadNotes('home')
    expect(m.$notes.get()).toMatchObject({ dir: '/cloud', notes: [], status: 'loading' })
  })

  it('choosing stores the picked folder; cancelling changes nothing', async () => {
    const m = await load()

    list.mockResolvedValue({ notes: [], truncated: false })
    selectPaths.mockResolvedValueOnce([])
    expect(await m.chooseNotesFolder('acme', 'Pick')).toBe(false)
    expect(m.directionNotesDir('acme')).toBeNull()

    selectPaths.mockResolvedValueOnce(['/picked'])
    expect(await m.chooseNotesFolder('acme', 'Pick')).toBe(true)
    expect(selectPaths).toHaveBeenLastCalledWith({ directories: true, title: 'Pick' })
    expect(m.directionNotesDir('acme')).toBe('/picked')
    expect(list).toHaveBeenLastCalledWith('/picked')
  })
})
