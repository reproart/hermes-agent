import { useStore } from '@nanostores/react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import type { HermesNoteFile } from '@/global'
import { useI18n } from '@/i18n'
import { directionBoardSlug } from '@/lib/direction-cards'
import { FileText, RefreshCw } from '@/lib/icons'
import { normalizeOrLocalPreviewTarget } from '@/lib/local-preview'
import { $notes, $notesDirs, chooseNotesFolder, loadNotes, setDirectionNotesDir } from '@/store/direction-notes'
import { notifyError } from '@/store/notifications'
import { setPreviewTarget } from '@/store/preview'

const INITIAL_ROWS = 6

const dateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

/** Folder path for display: home-relative when possible, middle-truncated by CSS. */
const shortPath = (dir: string) => dir.replace(/^\/(?:Users|home)\/[^/]+/, '~')

/**
 * The direction's notes folder (e.g. an iA Writer library folder): the files in
 * it, preview in the side pane, open in iA Writer / reveal in Finder. Editing
 * happens in the editor or through the agent — chats of this direction start in
 * this folder, so the agent reads and writes them with its ordinary file tools.
 */
export function DirectionNotes({ profile }: { profile: string }) {
  const copy = useI18n().t.directionNotes
  const dirs = useStore($notesDirs)
  const state = useStore($notes)
  const [expanded, setExpanded] = useState(false)
  const dir = dirs[directionBoardSlug(profile)] ?? null

  useEffect(() => {
    void loadNotes(profile)
  }, [profile, dir])

  const choose = () =>
    void chooseNotesFolder(profile, copy.chooseTitle).catch(err => notifyError(err, copy.chooseFailed))

  const open = async (file: HermesNoteFile) => {
    const target = await normalizeOrLocalPreviewTarget(file.path).catch(() => null)

    if (target) {
      setPreviewTarget(target)
    }
  }

  const act = (run: () => Promise<{ error?: string; ok: boolean }>) =>
    void run().then(
      result => {
        if (!result.ok) {
          notifyError(new Error(result.error || copy.openFailed), copy.openFailed)
        }
      },
      err => notifyError(err, copy.openFailed)
    )

  if (!dir) {
    return (
      <section className="flex flex-col gap-1">
        <h3 className="text-xs font-semibold tracking-wide text-(--ui-text-secondary) uppercase">{copy.title}</h3>
        <p className="text-xs text-(--ui-text-tertiary)">{copy.hint}</p>
        <Button className="self-start" onClick={choose} size="xs" variant="secondary">
          {copy.chooseFolder}
        </Button>
      </section>
    )
  }

  const rows = expanded ? state.notes : state.notes.slice(0, INITIAL_ROWS)

  return (
    <section className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <h3 className="text-xs font-semibold tracking-wide text-(--ui-text-secondary) uppercase">{copy.title}</h3>
        <span className="min-w-0 flex-1 truncate text-[0.6875rem] text-(--ui-text-tertiary)" dir="rtl" title={dir}>
          <bdi>{shortPath(dir)}</bdi>
        </span>
        <button
          aria-label={copy.refresh}
          className="text-(--ui-text-tertiary) hover:text-foreground"
          onClick={() => void loadNotes(profile)}
          title={copy.refresh}
          type="button"
        >
          <RefreshCw className="size-3.5" />
        </button>
        <Button onClick={choose} size="xs" variant="text">
          {copy.changeFolder}
        </Button>
        <Button onClick={() => setDirectionNotesDir(profile, null)} size="xs" variant="text">
          {copy.removeFolder}
        </Button>
      </div>

      {state.status === 'error' && (
        <p className="text-xs text-destructive">
          {copy.loadFailed} {state.error}
        </p>
      )}

      {state.status === 'ready' && state.notes.length === 0 && (
        <p className="text-xs text-(--ui-text-tertiary)">{copy.empty}</p>
      )}

      <ul className="flex flex-col">
        {rows.map(file => (
          <li
            className="group/note flex items-center gap-2 rounded-md px-1 py-1 hover:bg-(--chrome-action-hover)"
            key={file.path}
          >
            <FileText className="size-3.5 shrink-0 text-(--ui-text-tertiary)" />
            <button
              className="min-w-0 flex-1 truncate text-left text-sm"
              onClick={() => void open(file)}
              title={file.path}
              type="button"
            >
              {file.name}
            </button>
            <span className="shrink-0 text-[0.6875rem] text-(--ui-text-tertiary)">
              {dateFormat.format(new Date(file.mtimeMs))}
            </span>
            <span className="flex shrink-0 gap-1 opacity-0 group-hover/note:opacity-100">
              <Button
                onClick={() => act(() => window.hermesDesktop.notes.open(file.path, 'ia-writer'))}
                size="xs"
                variant="ghost"
              >
                {copy.openInWriter}
              </Button>
              <Button onClick={() => act(() => window.hermesDesktop.notes.reveal(file.path))} size="xs" variant="ghost">
                {copy.reveal}
              </Button>
            </span>
          </li>
        ))}
      </ul>

      {state.notes.length > INITIAL_ROWS && (
        <Button className="self-start" onClick={() => setExpanded(open => !open)} size="xs" variant="text">
          {expanded ? copy.showFewer : copy.showAll(state.notes.length)}
        </Button>
      )}
      {state.truncated && <p className="text-[0.6875rem] text-(--ui-text-tertiary)">{copy.truncated}</p>}
    </section>
  )
}
