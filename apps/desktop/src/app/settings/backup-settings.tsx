import { useStore } from '@nanostores/react'
import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { getBackups, saveBackupSettings, startBackup } from '@/hermes'
import { type Translations, useI18n } from '@/i18n'
import { formatBytes } from '@/lib/direction-cards'
import { AlertTriangle, FolderOpen } from '@/lib/icons'
import { localeDateFormat } from '@/lib/locale-format'
import { notifyError } from '@/store/notifications'
import { $connection } from '@/store/session'
import type { BackupCopy, BackupOverview } from '@/types/hermes'

import { NotesCopySettings } from './notes-copy-settings'
import { ListRow, SettingsContent } from './primitives'
import { RestoreDialog } from './restore-dialog'

const POLL_MS = 1500

const dateFormat = localeDateFormat({ dateStyle: 'long', timeStyle: 'short' })
const when = (seconds: number) => dateFormat().format(seconds * 1000)

const errorText = (error: NonNullable<BackupOverview['last_error']>, b: Translations['settings']['backup']) =>
  b.errors[error.code] ?? error.text

export function BackupSettings() {
  const { t } = useI18n()
  const b = t.settings.backup
  const remote = useStore($connection)?.mode === 'remote'
  const [data, setData] = useState<BackupOverview | null>(null)
  const [starting, setStarting] = useState(false)
  const [restoring, setRestoring] = useState<Pick<BackupCopy, 'notes' | 'path'> | null>(null)
  const running = starting || Boolean(data?.running)

  const refresh = useCallback(async () => {
    try {
      setData(await getBackups())
    } catch (err) {
      notifyError(err, b.loadFailed)
    }
  }, [b.loadFailed])

  useEffect(() => {
    if (!remote) {
      void refresh()
    }
  }, [refresh, remote])

  useEffect(() => {
    if (!running) {
      return
    }

    const timer = window.setInterval(() => void refresh(), POLL_MS)

    return () => window.clearInterval(timer)
  }, [refresh, running])

  if (remote) {
    return (
      <SettingsContent>
        <h2 className="py-2 text-lg font-semibold">{b.title}</h2>
        <p className="text-sm text-(--ui-text-tertiary)">{b.remote}</p>
      </SettingsContent>
    )
  }

  if (!data) {
    return <SettingsContent>{null}</SettingsContent>
  }

  const save = async (change: { folder?: string; weekly?: boolean }) => {
    try {
      setData(await saveBackupSettings(change))
    } catch (err) {
      notifyError(err, b.saveFailed)
    }
  }

  const copyNow = async () => {
    setStarting(true)

    try {
      await startBackup()
      // It answers at once; give the copy a moment to report itself as running.
      await new Promise(resolve => window.setTimeout(resolve, 500))
    } catch (err) {
      notifyError(err, b.saveFailed)
    }

    await refresh()
    setStarting(false)
  }

  const chooseFolder = async () => {
    const [folder] = await window.hermesDesktop.selectPaths({
      directories: true,
      multiple: false,
      title: b.chooseFolder
    })

    if (folder) {
      await save({ folder })
    }
  }

  const chooseFile = async () => {
    const [path] = await window.hermesDesktop.selectPaths({
      filters: [{ extensions: ['zip'], name: 'ZIP' }],
      multiple: false,
      title: b.fromFile
    })

    if (path) {
      setRestoring({ notes: null, path })
    }
  }

  return (
    <SettingsContent>
      <h2 className="py-2 text-lg font-semibold">{b.title}</h2>
      <p className="text-sm text-(--ui-text-tertiary)">{b.intro}</p>

      <div className="mt-3 divide-y divide-(--ui-stroke-tertiary)">
        <ListRow
          action={
            <Button className="sm:justify-self-end" disabled={running} onClick={() => void copyNow()} size="sm">
              {running ? b.copying : b.copyNow}
            </Button>
          }
          description={
            data.last_error && !running ? (
              <span className="inline-flex items-start gap-1 text-destructive" role="alert">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                {b.failed(when(data.last_error.at), errorText(data.last_error, b))}
              </span>
            ) : undefined
          }
          title={data.last_success_at ? b.last(when(data.last_success_at)) : b.never}
        />
        <ListRow
          action={
            <Switch
              aria-label={b.weekly}
              checked={data.weekly}
              className="sm:justify-self-end"
              onCheckedChange={weekly => void save({ weekly })}
            />
          }
          description={b.weeklyHint}
          title={b.weekly}
        />
        <ListRow
          action={
            <div className="flex flex-wrap gap-2 sm:justify-self-end">
              {data.folder && (
                <Button onClick={() => void save({ folder: '' })} size="sm" variant="ghost">
                  {b.resetFolder}
                </Button>
              )}
              <Button onClick={() => void chooseFolder()} size="sm" variant="outline">
                {b.chooseFolder}
              </Button>
            </div>
          }
          description={
            <>
              <span className="block font-mono wrap-anywhere">{data.folder || data.default_folder}</span>
              <span className="mt-1 block">{data.folder ? b.folderHint : b.sameDisk}</span>
            </>
          }
          title={b.folder}
        />
        <ListRow
          description={
            data.note_folders.length ? (
              <span className="font-mono whitespace-pre-line wrap-anywhere">{data.note_folders.join('\n')}</span>
            ) : (
              b.noNotes
            )
          }
          title={b.notes}
          wide
        />
      </div>

      <NotesCopySettings />

      <div className="mt-6 flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{b.copies}</h3>
        <Button onClick={() => void chooseFile()} size="sm" variant="ghost">
          {b.fromFile}
        </Button>
      </div>
      {data.copies.length === 0 ? (
        <p className="mt-2 text-sm text-(--ui-text-tertiary)">{b.empty}</p>
      ) : (
        <ul className="divide-y divide-(--ui-stroke-tertiary)">
          {data.copies.map(copy => (
            <li className="flex items-center gap-3 py-2.5" key={copy.path}>
              <div className="min-w-0 flex-1">
                <div className="text-[length:var(--conversation-text-font-size)]">{when(copy.created_at)}</div>
                <div className="mt-0.5 text-[length:var(--conversation-caption-font-size)] text-(--ui-text-tertiary)">
                  {[
                    b.kinds[copy.kind],
                    formatBytes(copy.size),
                    copy.notes ? b.noteCount(copy.notes) : '',
                    copy.left_out ? b.leftOut(copy.left_out) : ''
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              </div>
              <Button
                aria-label={b.reveal}
                onClick={() => void window.hermesDesktop.backup.reveal(copy.path)}
                size="icon-sm"
                title={b.reveal}
                variant="ghost"
              >
                <FolderOpen className="size-3.5" />
              </Button>
              <Button
                disabled={running}
                onClick={() => setRestoring({ notes: copy.kind.startsWith('pre-') ? 0 : copy.notes, path: copy.path })}
                size="sm"
                variant="outline"
              >
                {b.restore}
              </Button>
            </li>
          ))}
        </ul>
      )}

      <RestoreDialog copy={restoring} onClose={() => setRestoring(null)} />
    </SettingsContent>
  )
}
