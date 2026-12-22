import { type KeyboardEvent, type RefObject, useMemo, useState } from 'react'

import type { HermesNoteFile } from '@/global'
import { useI18n } from '@/i18n'
import type { TextEdit } from '@/lib/note-edit-ops'
import { completeLink, noteLinkName, openLinkAt, suggestNotes } from '@/lib/note-links'
import { cn } from '@/lib/utils'

interface LinkSuggestionsOptions {
  editorRef: RefObject<HTMLTextAreaElement | null>
  file: HermesNoteFile
  insert: (area: HTMLTextAreaElement, edit: TextEdit) => void
  notes: readonly HermesNoteFile[]
}

/** Notes to choose from while `[[name` is being typed in the editor. */
export function useLinkSuggestions({ editorRef, file, insert, notes }: LinkSuggestionsOptions) {
  const [open, setOpen] = useState<null | { query: string; start: number }>(null)
  const [active, setActive] = useState(0)

  const items = useMemo(
    () =>
      open
        ? suggestNotes(
            notes.filter(note => note.path !== file.path),
            open.query
          )
        : [],
    [file.path, notes, open]
  )

  const update = (area: HTMLTextAreaElement) => {
    setOpen(area.selectionStart === area.selectionEnd ? openLinkAt(area.value, area.selectionStart) : null)
    setActive(0)
  }

  const pick = (note: HermesNoteFile) => {
    const area = editorRef.current

    if (area && open) {
      insert(area, completeLink(area.value, open.start + open.query.length, open.start, noteLinkName(note, notes)))
      setOpen(null)
    }
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (items.length === 0 || event.nativeEvent.isComposing) {
      return
    }

    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]

    if (step) {
      event.preventDefault()
      setActive((active + step + items.length) % items.length)
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault()
      pick(items[active])
    } else if (event.key === 'Escape') {
      event.preventDefault()
      setOpen(null)
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      setOpen(null)
    }
  }

  return { active, items, onKeyDown, pick, update }
}

export function NoteLinkSuggestions({ state }: { state: ReturnType<typeof useLinkSuggestions> }) {
  const copy = useI18n().t.directionNotes.links

  if (state.items.length === 0) {
    return null
  }

  return (
    <div className="flex shrink-0 items-center gap-1 border-b border-(--ui-stroke-tertiary) px-3 py-1">
      <div aria-label={copy.suggestions} className="flex min-w-0 flex-1 flex-wrap gap-1" role="listbox">
        {state.items.map((note, index) => (
          <button
            aria-selected={index === state.active}
            className={cn(
              'max-w-56 truncate rounded px-2 py-0.5 text-xs',
              index === state.active ? 'bg-primary/15 text-foreground' : 'text-(--ui-text-secondary)'
            )}
            key={note.path}
            onClick={() => state.pick(note)}
            onMouseDown={event => event.preventDefault()}
            role="option"
            title={note.path}
            type="button"
          >
            {note.folder && <span className="text-(--ui-text-tertiary)">{note.folder}/</span>}
            {note.name.replace(/\.[^.]+$/, '')}
          </button>
        ))}
      </div>
      <span className="shrink-0 text-[0.6875rem] text-(--ui-text-tertiary)">{copy.suggestionsHint}</span>
    </div>
  )
}
