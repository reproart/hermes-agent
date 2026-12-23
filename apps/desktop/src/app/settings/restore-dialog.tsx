import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { restoreBackupNotes } from '@/hermes'
import { useI18n } from '@/i18n'
import { restoreEverything } from '@/store/backup'
import { notify } from '@/store/notifications'
import type { BackupCopy } from '@/types/hermes'

interface RestoreDialogProps {
  copy: Pick<BackupCopy, 'notes' | 'path'> | null
  onClose: () => void
}

/** Two different things to ask of a backup: give back lost notes, or turn all of Hermes back. */
export function RestoreDialog({ copy, onClose }: RestoreDialogProps) {
  const { t } = useI18n()
  const b = t.settings.backup
  const [busy, setBusy] = useState<'all' | 'notes' | null>(null)
  const [error, setError] = useState('')

  useEffect(() => setError(''), [copy])

  async function run(what: 'all' | 'notes', work: () => Promise<void>) {
    setBusy(what)
    setError('')

    try {
      await work()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const notes = async (archive: string) => {
    const { aside, aside_folder: folder, restored, unchanged } = await restoreBackupNotes(archive)

    if (!aside && !restored && !unchanged) {
      throw new Error(b.noNotesInCopy)
    }

    notify({
      action: folder ? { label: b.reveal, onClick: () => void window.hermesDesktop.backup.reveal(folder) } : undefined,
      durationMs: folder ? 0 : 10_000,
      kind: 'success',
      message: aside ? b.notesAside(aside) : '',
      title: restored ? b.notesRestored(restored) : b.notesAllThere
    })
  }

  return (
    <Dialog onOpenChange={open => !open && !busy && onClose()} open={copy !== null}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{b.restoreTitle}</DialogTitle>
          <DialogDescription>{busy === 'all' ? b.restoring : b.restoreIntro}</DialogDescription>
        </DialogHeader>

        {copy && busy !== 'all' && (
          <div className="grid gap-4 text-sm">
            {copy.notes !== 0 && (
              <section className="grid justify-items-start gap-2">
                <p>{b.notesHint}</p>
                <Button
                  disabled={busy !== null}
                  onClick={() => void run('notes', () => notes(copy.path))}
                  size="sm"
                  variant="outline"
                >
                  {busy === 'notes' ? t.common.loading : b.restoreNotes}
                </Button>
              </section>
            )}
            <section className="grid justify-items-start gap-2">
              <p>{b.allHint}</p>
              <Button
                disabled={busy !== null}
                onClick={() => void run('all', () => restoreEverything(copy.path))}
                size="sm"
                variant="destructive"
              >
                {b.restoreAll}
              </Button>
            </section>
          </div>
        )}

        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}

        <DialogFooter>
          <Button disabled={busy !== null} onClick={onClose} variant="ghost">
            {t.common.cancel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
