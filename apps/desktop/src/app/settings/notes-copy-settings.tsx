import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { getNotesCopy, saveNotesCopy, startNotesCopy } from '@/hermes'
import { useI18n } from '@/i18n'
import { AlertTriangle } from '@/lib/icons'
import { localeDateFormat } from '@/lib/locale-format'
import { notifyError } from '@/store/notifications'
import type { NotesCopyOverview } from '@/types/hermes'

import { ListRow } from './primitives'

const POLL_MS = 1500
const HOURS = [1, 3, 6, 12, 24]
const dateFormat = localeDateFormat({ dateStyle: 'long', timeStyle: 'short' })
const when = (seconds: number) => dateFormat().format(seconds * 1000)

/**
 * A copy of the notes folders on another computer, kept current while the app is open: the machine that trains a
 * model on the user's notes (a DGX Spark) has no iCloud. rsync over ssh with a key, or into a mounted folder.
 */
export function NotesCopySettings() {
  const c = useI18n().t.settings.backup.notesCopy
  const [data, setData] = useState<NotesCopyOverview | null>(null)
  const [target, setTarget] = useState('')
  const [starting, setStarting] = useState(false)
  const running = starting || Boolean(data?.running)

  const refresh = useCallback(async () => {
    try {
      const next = await getNotesCopy()
      setData(next)

      return next
    } catch (err) {
      notifyError(err, c.loadFailed)

      return null
    }
  }, [c.loadFailed])

  useEffect(() => {
    void refresh().then(next => next && setTarget(next.target ?? ''))
  }, [refresh])

  useEffect(() => {
    if (!running) {
      return
    }

    const timer = window.setInterval(() => void refresh(), POLL_MS)

    return () => window.clearInterval(timer)
  }, [refresh, running])

  if (!data) {
    return null
  }

  const save = async (change: { every_hours?: number; target?: string }) => {
    try {
      const next = await saveNotesCopy(change)
      setData(next)
      setTarget(next.target ?? '')
    } catch (err) {
      notifyError(err, c.saveFailed)
    }
  }

  const copyNow = async () => {
    setStarting(true)

    try {
      await startNotesCopy()
      await new Promise(resolve => window.setTimeout(resolve, 500))
    } catch (err) {
      notifyError(err, c.saveFailed)
    }

    await refresh()
    setStarting(false)
  }

  const error = data.last_error && !running ? data.last_error : null

  return (
    <>
      <h3 className="mt-6 text-sm font-medium">{c.title}</h3>
      <p className="mt-1 text-sm text-(--ui-text-tertiary)">{c.intro}</p>
      <div className="mt-2 divide-y divide-(--ui-stroke-tertiary)">
        <ListRow
          action={
            <form
              className="flex gap-2 sm:justify-self-end"
              onSubmit={event => {
                event.preventDefault()
                void save({ target })
              }}
            >
              <Input
                aria-label={c.target}
                className="h-8 w-72 font-mono text-xs"
                onChange={event => setTarget(event.target.value)}
                placeholder="andrew@spark:.cache/gb10-train/notes/library"
                value={target}
              />
              <Button disabled={target.trim() === (data.target ?? '')} size="sm" type="submit" variant="outline">
                {c.save}
              </Button>
            </form>
          }
          description={c.targetHint}
          title={c.target}
        />
        <ListRow
          action={
            <div className="flex flex-wrap gap-1 sm:justify-self-end">
              {HOURS.map(hours => (
                <Button
                  aria-pressed={data.every_hours === hours}
                  key={hours}
                  onClick={() => void save({ every_hours: hours })}
                  size="xs"
                  variant={data.every_hours === hours ? 'secondary' : 'ghost'}
                >
                  {c.hours(hours)}
                </Button>
              ))}
            </div>
          }
          title={c.every}
        />
        <ListRow
          action={
            <Button
              className="sm:justify-self-end"
              disabled={running || !data.target}
              onClick={() => void copyNow()}
              size="sm"
            >
              {running ? c.copying : c.copyNow}
            </Button>
          }
          description={
            error ? (
              <span className="inline-flex items-start gap-1 text-destructive" role="alert">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                {c.failed(when(error.at), c.errors[error.code] ?? error.text)}
              </span>
            ) : data.target ? undefined : (
              c.off
            )
          }
          title={data.last_success_at ? c.last(when(data.last_success_at)) : c.never}
        />
      </div>
    </>
  )
}
