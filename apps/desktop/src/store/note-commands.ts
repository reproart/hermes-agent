import { atom } from 'nanostores'

/**
 * The user's own note-editor commands ("Save as a command"): a name and an instruction for the
 * model. Per device (localStorage); the built-in commands live in the backend.
 */

export interface NoteCommand {
  id: string
  instruction: string
  name: string
}

const KEY = 'hermes:notes:commands:v1'
const MAX_COMMANDS = 30

function read(): NoteCommand[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(KEY) || '[]')

    return Array.isArray(parsed)
      ? parsed.filter(
          (item): item is NoteCommand =>
            Boolean(item) &&
            typeof item.id === 'string' &&
            typeof item.name === 'string' &&
            typeof item.instruction === 'string'
        )
      : []
  } catch {
    return []
  }
}

export const $noteCommands = atom<NoteCommand[]>(read())

function write(next: NoteCommand[]) {
  $noteCommands.set(next)

  try {
    window.localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Not persisted; still applies for this run.
  }
}

/** Adds a command, or updates the one with the same name (case-insensitive). */
export function saveNoteCommand(name: string, instruction: string): NoteCommand | null {
  const cleanName = name.trim()
  const cleanInstruction = instruction.trim()

  if (!cleanName || !cleanInstruction) {
    return null
  }

  const current = $noteCommands.get()
  const existing = current.find(item => item.name.toLowerCase() === cleanName.toLowerCase())

  const command = {
    id: existing?.id ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    instruction: cleanInstruction,
    name: cleanName
  }

  write(
    existing
      ? current.map(item => (item.id === existing.id ? command : item))
      : [...current, command].slice(-MAX_COMMANDS)
  )

  return command
}

export function deleteNoteCommand(id: string) {
  write($noteCommands.get().filter(item => item.id !== id))
}
