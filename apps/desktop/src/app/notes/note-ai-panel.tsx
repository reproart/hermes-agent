import { useMemo } from 'react'

import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import type { NoteWarning } from '@/lib/note-guard'
import { collapseUnchanged, type DiffPart, diffText } from '@/lib/text-diff'
import { cn } from '@/lib/utils'

export interface NoteAiReview {
  /** Human name of the command that produced it. */
  command: string
  error?: string
  model: string
  original: string
  progress: { done: number; total: number } | null
  result: string
  /** Applies to the selection (true) or the whole note. */
  selection: boolean
  status: 'error' | 'review' | 'running'
  warnings: NoteWarning[]
}

function warningText(copy: ReturnType<typeof useI18n>['t']['directionNotes']['editor'], warning: NoteWarning) {
  const items = warning.missing.slice(0, 8).join(', ') + (warning.missing.length > 8 ? ', …' : '')

  switch (warning.id) {
    case 'tags':
      return copy.warnings.tags(items)

    case 'links':
      return copy.warnings.links(items)

    case 'numbers':
      return copy.warnings.numbers(items)

    case 'code':
      return copy.warnings.code(items)

    case 'length':
      return copy.warnings.length(Math.round(Math.abs((warning.ratio ?? 1) - 1) * 100))

    default:
      return copy.warnings.empty
  }
}

/** Added line breaks are invisible on a highlighted background; mark them. */
const visibleBreaks = (text: string) => text.replace(/\n/g, '↵\n')

function Diff({ parts }: { parts: DiffPart[] }) {
  const copy = useI18n().t.directionNotes.editor
  const view = useMemo(() => collapseUnchanged(parts), [parts])

  return (
    <div className="text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
      {view.map((part, index) => {
        if (part.kind === 'skip') {
          return (
            <span className="block py-1 text-center text-xs text-(--ui-text-tertiary)" key={index}>
              {copy.diffSkipped(part.count)}
            </span>
          )
        }

        return (
          <span
            className={cn(
              part.kind === 'add' && 'rounded-sm bg-emerald-500/20 text-foreground',
              part.kind === 'del' &&
                'rounded-sm bg-red-500/20 text-(--ui-text-secondary) line-through decoration-red-500/60'
            )}
            key={index}
          >
            {part.kind === 'add' ? visibleBreaks(part.text) : part.text}
          </span>
        )
      })}
    </div>
  )
}

/**
 * The right-hand pane while a model command runs and after it answers: progress with a Stop
 * button, the model's name, warnings from the safety checks, and the proposed change as a diff
 * with Accept / Reject. Nothing is applied until Accept.
 */
export function NoteAiPanel({
  onAccept,
  onReject,
  onStop,
  review
}: {
  onAccept: () => void
  onReject: () => void
  onStop: () => void
  review: NoteAiReview
}) {
  const copy = useI18n().t.directionNotes.editor

  const parts = useMemo(
    () => (review.status === 'review' ? diffText(review.original, review.result) : []),
    [review.original, review.result, review.status]
  )

  const unchanged = review.status === 'review' && review.original === review.result

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold">
            {review.status === 'review' ? copy.reviewing : review.command}
          </h3>
          <p className="truncate text-[0.6875rem] text-(--ui-text-tertiary)">
            {review.selection ? copy.applyToSelection : copy.applyToNote}
            {review.model ? ` · ${copy.model(review.model)}` : ''}
          </p>
        </div>
        {review.status === 'running' && (
          <>
            <span className="text-xs text-(--ui-text-secondary)">
              {copy.running(review.progress?.done ?? 0, review.progress?.total ?? 1)}
            </span>
            <Button onClick={onStop} size="xs" variant="secondary">
              {copy.stop}
            </Button>
          </>
        )}
        {review.status === 'review' && (
          <>
            <Button onClick={onReject} size="xs" variant="ghost">
              {copy.reject}
            </Button>
            <Button disabled={unchanged} onClick={onAccept} size="xs">
              {copy.accept}
            </Button>
          </>
        )}
        {review.status === 'error' && (
          <Button onClick={onReject} size="xs" variant="secondary">
            {copy.done}
          </Button>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
        {review.status === 'error' && <p className="text-sm text-destructive">{review.error}</p>}

        {review.status === 'review' && review.warnings.length > 0 && (
          <ul className="mb-3 grid gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
            {review.warnings.map(warning => (
              <li key={warning.id}>⚠ {warningText(copy, warning)}</li>
            ))}
          </ul>
        )}

        {unchanged && <p className="text-sm text-(--ui-text-tertiary)">{copy.noChanges}</p>}
        {review.status === 'review' && !unchanged && <Diff parts={parts} />}
      </div>
    </div>
  )
}
