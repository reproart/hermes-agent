import { type ReactNode, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import type { HermesNoteFile } from '@/global'
import { getRelatedNotes } from '@/hermes'
import { useI18n } from '@/i18n'
import { FileText } from '@/lib/icons'
import { appendNoteLink, noteLinkName } from '@/lib/note-links'
import { notifyError } from '@/store/notifications'
import type { RelatedNote, RelatedNotes } from '@/types/hermes'

/** The note's connections; null while loading or when they cannot be read (the note itself still shows). */
export function useRelatedNotes(dir: null | string, path: string, version: number): null | RelatedNotes {
  const [related, setRelated] = useState<null | RelatedNotes>(null)

  useEffect(() => {
    let live = true

    if (dir) {
      getRelatedNotes(dir, path).then(
        result => live && setRelated(result),
        () => live && setRelated(null)
      )
    }

    return () => {
      live = false
    }
  }, [dir, path, version])

  return related
}

interface RowProps {
  action?: ReactNode
  note: RelatedNote
  onOpen: (note: RelatedNote) => void
  text?: string
}

function Row({ action, note, onOpen, text }: RowProps) {
  return (
    <li className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-(--chrome-action-hover)">
      <FileText className="size-3.5 shrink-0 text-(--ui-text-tertiary)" />
      <button className="min-w-0 flex-1 text-left" onClick={() => onOpen(note)} title={note.path} type="button">
        <span className="block truncate text-sm">{note.title || note.file}</span>
        {text && <span className="block truncate text-xs text-(--ui-text-tertiary)">{text}</span>}
      </button>
      {action}
    </li>
  )
}

function Section({ children, title }: { children: ReactNode; title: string }) {
  return (
    <section>
      <h3 className="px-2 pt-3 pb-1 text-[0.6875rem] font-semibold text-(--ui-text-tertiary)">{title}</h3>
      <ul>{children}</ul>
    </section>
  )
}

interface NoteLinksPanelProps {
  file: HermesNoteFile
  notes: readonly HermesNoteFile[]
  onCreate: (name: string) => Promise<void>
  onLinked: () => void
  onOpen: (note: RelatedNote) => void
  related: RelatedNotes
}

/** Under a note: where it leads, what leads to it, and notes worth linking. */
export function NoteLinksPanel({ file, notes, onCreate, onLinked, onOpen, related }: NoteLinksPanelProps) {
  const copy = useI18n().t.directionNotes.links
  const [busy, setBusy] = useState(false)
  const { linked_from: linkedFrom, links_to: linksTo, missing } = related
  const similar = related.similar ?? []

  if (linksTo.length + linkedFrom.length + missing.length + similar.length === 0) {
    return null
  }

  const run = async (action: () => Promise<void>, failed: string) => {
    setBusy(true)

    try {
      await action()
    } catch (err) {
      notifyError(err, failed)
    } finally {
      setBusy(false)
    }
  }

  const link = (note: RelatedNote) =>
    run(async () => {
      const current = await window.hermesDesktop.notes.read(file.path)

      const saved = await window.hermesDesktop.notes.write(
        file.path,
        appendNoteLink(current.text, noteLinkName(note, notes)),
        current.mtimeMs,
        current.eol
      )

      if (!saved.ok) {
        throw new Error(copy.linkFailed)
      }

      onLinked()
    }, copy.linkFailed)

  return (
    <div className="mt-6 border-t border-(--ui-stroke-tertiary)">
      {linksTo.length > 0 && (
        <Section title={copy.linksTo}>
          {linksTo.map(note => (
            <Row key={note.path} note={note} onOpen={onOpen} />
          ))}
        </Section>
      )}
      {linkedFrom.length > 0 && (
        <Section title={copy.linkedFrom}>
          {linkedFrom.map(note => (
            <Row key={note.path} note={note} onOpen={onOpen} text={note.text} />
          ))}
        </Section>
      )}
      {similar.length > 0 && (
        <Section title={copy.similar}>
          {similar.map(note => (
            <Row
              action={
                <Button disabled={busy} onClick={() => void link(note)} size="xs" title={copy.linkTitle} variant="ghost">
                  {copy.link}
                </Button>
              }
              key={note.path}
              note={note}
              onOpen={onOpen}
            />
          ))}
        </Section>
      )}
      {missing.length > 0 && (
        <Section title={copy.missing}>
          {missing.map(name => (
            <li className="flex items-center gap-2 px-2 py-1" key={name}>
              <span className="min-w-0 flex-1 truncate text-sm text-(--ui-text-secondary)">{name}</span>
              <Button
                disabled={busy}
                onClick={() => void run(() => onCreate(name), copy.createFailed)}
                size="xs"
                variant="ghost"
              >
                {copy.create}
              </Button>
            </li>
          ))}
        </Section>
      )}
    </div>
  )
}
