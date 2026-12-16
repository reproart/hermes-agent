import { useStore } from '@nanostores/react'
import { useEffect, useMemo, useState } from 'react'

import { CompactMarkdown } from '@/components/chat/compact-markdown'
import { Button } from '@/components/ui/button'
import { Codicon } from '@/components/ui/codicon'
import type { HermesNoteFile } from '@/global'
import { useI18n } from '@/i18n'
import { directionBoardSlug } from '@/lib/direction-cards'
import { FileText } from '@/lib/icons'
import { filterNotes, tagCounts } from '@/lib/notes-filter'
import { cn } from '@/lib/utils'
import { $notes, $notesDirs, chooseNotesFolder, loadNotes, setDirectionNotesDir } from '@/store/direction-notes'
import { notifyError } from '@/store/notifications'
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
  const [chipTags, setChipTags] = useState<string[]>([])
  const [selected, setSelected] = useState<HermesNoteFile | null>(null)
  const profile = normalizeProfileKey(newChatProfile ?? gatewayProfile)
  const dir = dirs[directionBoardSlug(profile)] ?? null

  useEffect(() => {
    void loadNotes(profile)
  }, [profile, dir])

  useRefreshHotkey(() => void loadNotes(profile))

  const visible = useMemo(() => filterNotes(state.notes, query, chipTags), [chipTags, query, state.notes])

  // Chips offer the tags of the notes that match the text search, so picking one never
  // leads to an empty list; selected chips stay listed even when their count drops to 0.
  const tags = useMemo(() => {
    const counts = tagCounts(filterNotes(state.notes, query))
    const known = new Set(counts.map(entry => entry.tag))

    return [...counts, ...chipTags.filter(tag => !known.has(tag)).map(tag => ({ count: 0, tag }))]
  }, [chipTags, query, state.notes])

  const toggleTag = (tag: string) =>
    setChipTags(current => (current.includes(tag) ? current.filter(item => item !== tag) : [...current, tag]))

  const choose = () =>
    void chooseNotesFolder(profile, copy.chooseTitle).catch(err => notifyError(err, copy.chooseFailed))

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
      <div
        className={cn(
          'grid h-full min-h-0',
          selected ? 'grid-cols-[minmax(16rem,24rem)_minmax(0,1fr)]' : 'grid-cols-1'
        )}
      >
        <div className="min-h-0 overflow-y-auto px-3 pb-6">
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

          {dir && tags.length > 0 && (
            <div className="flex max-h-24 flex-wrap items-center gap-1 overflow-y-auto px-1 pt-2 pb-1">
              {tags.map(({ count, tag }) => (
                <button
                  aria-pressed={chipTags.includes(tag)}
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[0.6875rem] transition-colors',
                    chipTags.includes(tag)
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-(--ui-bg-quaternary) text-(--ui-text-secondary) hover:text-foreground'
                  )}
                  key={tag}
                  onClick={() => toggleTag(tag)}
                  type="button"
                >
                  #{tag}
                  <span className="ml-1 opacity-60">{count}</span>
                </button>
              ))}
              {chipTags.length > 0 && (
                <Button onClick={() => setChipTags([])} size="xs" variant="text">
                  {copy.clearTags}
                </Button>
              )}
            </div>
          )}

          <ul className="flex flex-col pt-1">
            {visible.map(file => (
              <li
                className={cn(
                  'group/note flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-(--chrome-action-hover)',
                  selected?.path === file.path && 'bg-(--chrome-action-hover)'
                )}
                key={file.path}
              >
                <FileText className="size-4 shrink-0 text-(--ui-text-tertiary)" />
                <button
                  className="min-w-0 flex-1 truncate text-left text-sm"
                  onClick={() => setSelected(file)}
                  title={file.path}
                  type="button"
                >
                  {file.folder && <span className="text-(--ui-text-tertiary)">{file.folder}/</span>}
                  {file.name}
                </button>
                {!selected && (
                  <span className="shrink-0 text-xs text-(--ui-text-tertiary)">
                    {dateFormat.format(new Date(file.mtimeMs))}
                  </span>
                )}
                {!selected && (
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
                )}
              </li>
            ))}
          </ul>

          {state.truncated && <p className="pt-2 text-xs text-(--ui-text-tertiary)">{copy.truncated}</p>}
        </div>

        {selected && <NotePreview act={act} file={selected} onClose={() => setSelected(null)} />}
      </div>
    </PageSearchShell>
  )
}

/**
 * Inline preview of one note, always rendered as markdown: iA Writer saves
 * Markdown under a `.txt` name by default, so the extension says nothing about
 * the content (and plain text renders fine as markdown).
 */
function NotePreview({
  act,
  file,
  onClose
}: {
  act: (run: () => Promise<{ error?: string; ok: boolean }>) => void
  file: HermesNoteFile
  onClose: () => void
}) {
  const copy = useI18n().t.directionNotes
  const [state, setState] = useState<{ error?: string; text?: string; truncated?: boolean }>({})

  useEffect(() => {
    let live = true

    setState({})
    window.hermesDesktop.readFileText(file.path).then(
      result => live && setState({ text: result.text, truncated: result.truncated }),
      (err: unknown) => live && setState({ error: err instanceof Error ? err.message : String(err) })
    )

    return () => {
      live = false
    }
  }, [file.path])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()

    window.addEventListener('keydown', onKey)

    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <aside className="flex min-h-0 min-w-0 flex-col border-l border-(--ui-stroke-tertiary)">
      <header className="flex shrink-0 items-center gap-2 px-4 py-2">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold">{file.name}</h2>
          {file.folder && <p className="truncate text-[0.6875rem] text-(--ui-text-tertiary)">{file.folder}</p>}
        </div>
        <Button
          onClick={() => act(() => window.hermesDesktop.notes.open(file.path, 'ia-writer'))}
          size="xs"
          variant="secondary"
        >
          {copy.openInWriter}
        </Button>
        <Button onClick={() => act(() => window.hermesDesktop.notes.reveal(file.path))} size="xs" variant="ghost">
          {copy.reveal}
        </Button>
        <Button
          aria-label={copy.closePreview}
          onClick={onClose}
          size="icon-xs"
          title={copy.closePreview}
          variant="ghost"
        >
          <Codicon name="close" size="0.875rem" />
        </Button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
        {state.error && (
          <p className="text-sm text-destructive">
            {copy.previewFailed} {state.error}
          </p>
        )}
        {!state.error && state.text === undefined && (
          <p className="text-sm text-(--ui-text-tertiary)">{copy.previewLoading}</p>
        )}
        {state.text !== undefined && <CompactMarkdown className="text-sm text-foreground" text={state.text} />}
        {state.truncated && <p className="pt-3 text-xs text-(--ui-text-tertiary)">{copy.previewTruncated}</p>}
      </div>
    </aside>
  )
}
