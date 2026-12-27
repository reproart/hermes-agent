import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type { HermesLearnQuestion, HermesNoteFile } from '@/global'
import { proposeNoteQuestions } from '@/hermes'
import { useI18n } from '@/i18n'
import { hasLearnTag, learnProblem, mergeQuestions, withLearnTag } from '@/lib/note-learn'
import { cn } from '@/lib/utils'

interface NoteLearnPanelProps {
  file: HermesNoteFile
  onClose: () => void
  /** The note was written (the tag added): reload it. */
  onTagged: () => void
  text: string
}

type Phase =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'proposing' }
  | { kind: 'saving' }
  | { kind: 'error'; message: string }

const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err))

/**
 * Mark a note to learn from: the questions the user might ask about it, each with its answer as the note writes it.
 * The model proposes, the user keeps, edits or drops; saving writes them beside the note (`.learn/<name>.json`) and
 * tags the note #learn. The note's own text is never rewritten for training: the search returns it as it is.
 */
export function NoteLearnPanel({ file, onClose, onTagged, text }: NoteLearnPanelProps) {
  const copy = useI18n().t.directionNotes.learn
  const [questions, setQuestions] = useState<HermesLearnQuestion[]>([])
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' })
  const [note, setNote] = useState('')
  const tagged = hasLearnTag(text)

  useEffect(() => {
    let live = true

    window.hermesDesktop.notes.learnRead(file.path).then(
      saved => {
        if (live) {
          setQuestions(saved.questions)
          setPhase({ kind: 'idle' })
          setNote(saved.questions.length ? copy.savedOn(saved.approved ?? '') : '')
        }
      },
      (err: unknown) => live && setPhase({ kind: 'error', message: messageOf(err) })
    )

    return () => {
      live = false
    }
  }, [file.path, copy])

  const propose = async () => {
    setPhase({ kind: 'proposing' })

    try {
      const out = await proposeNoteQuestions({
        folder: file.folder ?? '',
        text,
        title: file.name.replace(/\.[^.]+$/, '')
      })

      const dropped = Object.values(out.dropped ?? {}).reduce((sum, n) => sum + n, 0)

      setQuestions(current => mergeQuestions(current, out.questions))
      setNote(copy.proposed(out.questions.length, dropped, out.model))
      setPhase({ kind: 'idle' })
    } catch (err) {
      setPhase({ kind: 'error', message: messageOf(err) })
    }
  }

  const save = async () => {
    setPhase({ kind: 'saving' })

    try {
      const usable = questions.filter(q => learnProblem(q, text) === null)
      await window.hermesDesktop.notes.learnWrite(file.path, usable)

      if (usable.length && !tagged) {
        const current = await window.hermesDesktop.notes.read(file.path)

        const written = await window.hermesDesktop.notes.write(
          file.path,
          withLearnTag(current.text),
          current.mtimeMs,
          current.eol
        )

        if (!written.ok) {
          throw new Error(copy.conflict)
        }

        onTagged()
      }

      setNote(copy.saved(usable.length))
      setPhase({ kind: 'idle' })
    } catch (err) {
      setPhase({ kind: 'error', message: messageOf(err) })
    }
  }

  const update = (index: number, patch: Partial<HermesLearnQuestion>) =>
    setQuestions(current => current.map((q, i) => (i === index ? { ...q, ...patch } : q)))

  const busy = phase.kind === 'loading' || phase.kind === 'proposing' || phase.kind === 'saving'
  const usable = questions.filter(q => learnProblem(q, text) === null).length

  return (
    <section aria-label={copy.title} className="mx-4 mb-3 rounded-md border border-(--ui-stroke-tertiary) p-3 text-sm">
      <header className="mb-2 flex items-center gap-2">
        <h3 className="flex-1 font-semibold">{copy.title}</h3>
        <span className="text-xs text-(--ui-text-tertiary)">{tagged ? copy.tagged : copy.untagged}</span>
        <Button onClick={onClose} size="xs" variant="ghost">
          {copy.close}
        </Button>
      </header>
      <p className="mb-2 text-xs text-(--ui-text-tertiary)">{copy.hint}</p>

      <ol className="flex flex-col gap-2">
        {questions.map((q, index) => {
          const problem = learnProblem(q, text)

          return (
            <li className="flex flex-col gap-1" key={index}>
              <Textarea
                aria-label={copy.question}
                className="min-h-0 text-sm"
                onChange={event => update(index, { question: event.target.value })}
                rows={2}
                value={q.question}
              />
              <div className="flex items-center gap-2">
                <Input
                  aria-label={copy.key}
                  className={cn('h-7 flex-1 text-xs', problem && 'border-destructive')}
                  onChange={event => update(index, { key: event.target.value })}
                  placeholder={copy.key}
                  value={q.key}
                />
                <Button
                  onClick={() => update(index, { style: q.style === 'explicit' ? 'implicit' : 'explicit' })}
                  size="xs"
                  title={copy.styleHint}
                  variant="outline"
                >
                  {q.style === 'explicit' ? copy.explicit : copy.implicit}
                </Button>
                <Button
                  aria-label={copy.remove}
                  onClick={() => setQuestions(current => current.filter((_q, i) => i !== index))}
                  size="xs"
                  variant="ghost"
                >
                  ×
                </Button>
              </div>
              {problem && <p className="text-xs text-destructive">{copy.problems[problem]}</p>}
            </li>
          )
        })}
      </ol>

      {questions.length === 0 && phase.kind === 'idle' && (
        <p className="text-xs text-(--ui-text-tertiary)">{copy.none}</p>
      )}

      <footer className="mt-3 flex flex-wrap items-center gap-2">
        <Button disabled={busy || !text.trim()} onClick={() => void propose()} size="xs" variant="secondary">
          {phase.kind === 'proposing' ? copy.proposing : copy.propose}
        </Button>
        <Button
          disabled={busy}
          onClick={() => setQuestions(current => [...current, { key: '', question: '', style: 'implicit' }])}
          size="xs"
          variant="ghost"
        >
          {copy.add}
        </Button>
        <span className="flex-1" />
        <Button disabled={busy} onClick={() => void save()} size="xs" variant="default">
          {phase.kind === 'saving' ? copy.saving : copy.save(usable)}
        </Button>
      </footer>
      {phase.kind === 'error' && <p className="mt-2 text-xs text-destructive">{phase.message}</p>}
      {phase.kind !== 'error' && note && <p className="mt-2 text-xs text-(--ui-text-tertiary)">{note}</p>}
    </section>
  )
}
