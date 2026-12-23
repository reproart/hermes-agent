import { atom } from 'nanostores'

import type { HermesNoteFile } from '@/global'
import { setSemanticLibraryFolder } from '@/hermes'
import { directionBoardSlug } from '@/lib/direction-cards'
import { noteFileStem } from '@/lib/note-slug'

/**
 * A direction's notes folder: a plain folder of text/markdown files, typically a
 * folder inside an iA Writer library (iCloud). The path lives on THIS machine
 * (the same iCloud folder sits at a different path on another Mac), so it is a
 * per-device setting, not part of the shared board. Nothing is ever created in
 * the folder by the app.
 */

const KEY = 'hermes:direction:notes-dirs:v1'

function readDirs(): Record<string, string> {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(KEY) || '{}')

    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

export const $notesDirs = atom<Record<string, string>>(readDirs())

/** Another window may have chosen a folder since this one started. */
export const reloadNotesDirs = () => $notesDirs.set(readDirs())

export const directionNotesDir = (profile: null | string | undefined): null | string =>
  $notesDirs.get()[directionBoardSlug(profile)] || null

/** Folders already registered with the backend this session (so opening Notes does not repeat it). */
const registered = new Set<string>()

/**
 * Tell the profile's backend about the notes folder, so the agent's `semantic_search` finds these
 * notes in any chat (otherwise it only knows its working directory). Best-effort: the notes page
 * works without it.
 */
export async function syncNotesLibrary(profile: string, dir: string, action: 'add' | 'remove' = 'add') {
  const key = `${profile}\n${dir}`

  if (action === 'add' && registered.has(key)) {
    return
  }

  try {
    await setSemanticLibraryFolder(profile, dir, action)

    if (action === 'add') {
      registered.add(key)
    }
  } catch {
    // The backend may be unreachable or too old; the next open of Notes retries.
  }
}

/**
 * Register every remembered notes folder (all profiles) with its backend. Run when the app connects,
 * so the agent knows the library in a chat started without ever opening Notes in this session.
 */
export function syncAllNotesLibraries() {
  for (const [profile, dir] of Object.entries($notesDirs.get())) {
    void syncNotesLibrary(profile, dir)
  }
}

export function setDirectionNotesDir(profile: string, dir: null | string) {
  const next = { ...$notesDirs.get() }
  const key = directionBoardSlug(profile)
  const previous = next[key]

  if (dir) {
    next[key] = dir
  } else {
    delete next[key]
  }

  $notesDirs.set(next)

  try {
    window.localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Not persisted; still applies for this run.
  }

  if (previous && previous !== dir) {
    registered.delete(`${profile}\n${previous}`)
    void syncNotesLibrary(profile, previous, 'remove')
  }

  if (dir) {
    void syncNotesLibrary(profile, dir, 'add')
  }
}

export interface NotesState {
  dir: null | string
  error: null | string
  notes: HermesNoteFile[]
  status: 'error' | 'idle' | 'loading' | 'ready'
  truncated: boolean
}

export const $notes = atom<NotesState>({ dir: null, error: null, notes: [], status: 'idle', truncated: false })

let loadToken = 0

/** List the direction's notes folder (a no-op state when none is set). */
export async function loadNotes(profile: string) {
  const dir = directionNotesDir(profile)
  const token = ++loadToken

  if (!dir) {
    $notes.set({ dir: null, error: null, notes: [], status: 'idle', truncated: false })

    return
  }

  const previous = $notes.get()

  // A refresh keeps the list on screen; another folder starts empty, not with the previous one's files.
  $notes.set(
    previous.dir === dir && previous.status === 'ready'
      ? previous
      : { dir, error: null, notes: [], status: 'loading', truncated: false }
  )

  try {
    const result = await window.hermesDesktop.notes.list(dir)

    if (token === loadToken) {
      $notes.set(
        result.error
          ? { dir, error: result.error, notes: [], status: 'error', truncated: false }
          : { dir, error: null, notes: result.notes, status: 'ready', truncated: result.truncated }
      )
    }
  } catch (err) {
    if (token === loadToken) {
      $notes.set({
        dir,
        error: err instanceof Error ? err.message : String(err),
        notes: [],
        status: 'error',
        truncated: false
      })
    }
  }
}

/** Ask the user for the folder (their own choice: the app never creates one). Returns whether one was picked. */
export async function chooseNotesFolder(profile: string, title: string): Promise<boolean> {
  const [picked] = await window.hermesDesktop.selectPaths({ directories: true, title })

  if (!picked) {
    return false
  }

  setDirectionNotesDir(profile, picked)
  await loadNotes(profile)

  return true
}

export interface SavedNote {
  dir: string
  name: string
  path: string
}

/**
 * Save `text` (an answer) as `<latin-title>.md` in the direction's notes folder. When no folder is
 * chosen yet the user is asked for one first; returns null if they decline. Never overwrites: a
 * taken name gets " 2", " 3"… (decided by the main process).
 */
export async function saveAnswerToNotes(
  profile: string,
  text: string,
  chooseTitle: string,
  /** Who wrote it when not the user, see lib/note-authors. */
  author: null | string = null
): Promise<null | SavedNote> {
  let dir = directionNotesDir(profile)

  if (!dir) {
    if (!(await chooseNotesFolder(profile, chooseTitle))) {
      return null
    }

    dir = directionNotesDir(profile)
  }

  if (!dir) {
    return null
  }

  const created = await window.hermesDesktop.notes.create(dir, noteFileStem(text), text, author)

  void loadNotes(profile)

  return { dir, name: created.name, path: created.path }
}
