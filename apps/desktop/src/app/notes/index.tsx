import { useStore } from '@nanostores/react'
import { useEffect, useMemo, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Codicon } from '@/components/ui/codicon'
import type { HermesNoteFile } from '@/global'
import { useI18n } from '@/i18n'
import { directionBoardSlug } from '@/lib/direction-cards'
import { FileText } from '@/lib/icons'
import { normalizeOrLocalPreviewTarget } from '@/lib/local-preview'
import { $notes, $notesDirs, chooseNotesFolder, loadNotes, setDirectionNotesDir } from '@/store/direction-notes'
import { notifyError } from '@/store/notifications'
import { setPreviewTarget } from '@/store/preview'
import { $activeGatewayProfile, $newChatProfile, normalizeProfileKey } from '@/store/profile'

import { useRefreshHotkey } from '../hooks/use-refresh-hotkey'
import { PageSearchShell } from '../page-search-shell'
import type { SetStatusbarItemGroup } from '../shell/statusbar-controls'

const dateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

/** Folder path for display: home-relative when possible. */
const shortPath = (dir: string) => dir.replace(/^\/(?:Users|home)\/[^/]+/, '~')

interface NotesViewProps extends React.ComponentProps<'section'> {
  setStatusbarItemGroup?: SetStatusbarItemGroup
}

/**
 * The current direction's notes: the files of its notes folder (e.g. a folder in
 * an iA Writer library). Its own page rather than part of the direction board so
 * the board stays about tasks. Chats of the direction start in this folder, so
 * the agent reads and writes the same files with its ordinary file tools.
 */
export function NotesView({ setStatusbarItemGroup: _setStatusbarItemGroup, ...props }: NotesViewProps) {
  const copy = useI18n().t.directionNotes
  const newChatProfile = useStore($newChatProfile)
  const gatewayProfile = useStore($activeGatewayProfile)
  const dirs = useStore($notesDirs)
  const state = useStore($notes)
  const [query, setQuery] = useState('')
  const profile = normalizeProfileKey(newChatProfile ?? gatewayProfile)
  const dir = dirs[directionBoardSlug(profile)] ?? null

  useEffect(() => {
    void loadNotes(profile)
  }, [profile, dir])

  useRefreshHotkey(() => void loadNotes(profile))

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()

    return needle ? state.notes.filter(file => file.name.toLowerCase().includes(needle)) : state.notes
  }, [query, state.notes])

  const choose = () =>
    void chooseNotesFolder(profile, copy.chooseTitle).catch(err => notifyError(err, copy.chooseFailed))

  const preview = async (file: HermesNoteFile) => {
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

  return (
    <PageSearchShell
      {...props}
      onSearchChange={setQuery}
      searchHidden={!dir || state.notes.length === 0}
      searchPlaceholder={copy.search}
      searchTrailingAction={
        <Button
          aria-label={copy.refresh}
          className="text-(--ui-text-tertiary) hover:bg-transparent hover:text-foreground"
          onClick={() => void loadNotes(profile)}
          size="icon-xs"
          title={copy.refresh}
          type="button"
          variant="ghost"
        >
          <Codicon name="refresh" size="0.875rem" spinning={state.status === 'loading'} />
        </Button>
      }
      searchValue={query}
      tabs={
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="text-sm font-semibold tracking-wide text-(--ui-text-secondary) uppercase">
            {copy.title} · {profile}
          </h1>
          {dir && (
            <>
              <span className="min-w-0 truncate text-[0.6875rem] text-(--ui-text-tertiary)" title={dir}>
                {shortPath(dir)}
              </span>
              <Button onClick={choose} size="xs" variant="text">
                {copy.changeFolder}
              </Button>
              <Button onClick={() => setDirectionNotesDir(profile, null)} size="xs" variant="text">
                {copy.removeFolder}
              </Button>
            </>
          )}
        </div>
      }
    >
      <div className="h-full overflow-y-auto px-3 pb-6">
        {!dir && (
          <div className="mx-auto flex max-w-md flex-col items-start gap-2 pt-10">
            <p className="text-sm text-(--ui-text-secondary)">{copy.hint}</p>
            <Button onClick={choose} size="sm" variant="secondary">
              {copy.chooseFolder}
            </Button>
          </div>
        )}

        {dir && state.status === 'error' && (
          <p className="pt-4 text-sm text-destructive">
            {copy.loadFailed} {state.error}
          </p>
        )}

        {dir && state.status === 'ready' && state.notes.length === 0 && (
          <p className="pt-6 text-sm text-(--ui-text-tertiary)">{copy.empty}</p>
        )}

        {dir && state.notes.length > 0 && visible.length === 0 && (
          <p className="pt-6 text-sm text-(--ui-text-tertiary)">{copy.noMatches}</p>
        )}

        <ul className="flex flex-col pt-1">
          {visible.map(file => (
            <li
              className="group/note flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-(--chrome-action-hover)"
              key={file.path}
            >
              <FileText className="size-4 shrink-0 text-(--ui-text-tertiary)" />
              <button
                className="min-w-0 flex-1 truncate text-left text-sm"
                onClick={() => void preview(file)}
                title={file.path}
                type="button"
              >
                {file.name}
              </button>
              <span className="shrink-0 text-xs text-(--ui-text-tertiary)">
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
                <Button
                  onClick={() => act(() => window.hermesDesktop.notes.reveal(file.path))}
                  size="xs"
                  variant="ghost"
                >
                  {copy.reveal}
                </Button>
              </span>
            </li>
          ))}
        </ul>

        {state.truncated && <p className="pt-2 text-xs text-(--ui-text-tertiary)">{copy.truncated}</p>}
      </div>
    </PageSearchShell>
  )
}
