import { useStore } from '@nanostores/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { CompactMarkdown } from '@/components/chat/compact-markdown'
import { IconAction } from '@/components/icon-action'
import { PageLoader } from '@/components/page-loader'
import { Reader } from '@/components/reader'
import { Button } from '@/components/ui/button'
import { Codicon } from '@/components/ui/codicon'
import { CopyButton } from '@/components/ui/copy-button'
import type { HermesNoteFile } from '@/global'
import { useI18n } from '@/i18n'
import { noteCardDraft } from '@/lib/card-drafts'
import { directionBoardSlug } from '@/lib/direction-cards'
import { FileText } from '@/lib/icons'
import { localeDateFormat } from '@/lib/locale-format'
import { authorNames } from '@/lib/note-authors'
import { linkNotes, noteLinkAt } from '@/lib/note-links'
import { filterNotes, parseNotesQuery, tagCounts } from '@/lib/notes-filter'
import { showBlock, topBlock, withoutHeader } from '@/lib/reader'
import { cn } from '@/lib/utils'
import {
  $notes,
  $notesDirs,
  chooseNotesFolder,
  loadNotes,
  setDirectionNotesDir,
  syncNotesLibrary
} from '@/store/direction-notes'
import { beginNewCard } from '@/store/new-card'
import { notifyError } from '@/store/notifications'
import { $noteToOpen } from '@/store/open-target'
import { $activeGatewayProfile, $newChatProfile, normalizeProfileKey } from '@/store/profile'
import { offerToRead } from '@/store/reader'
import { $semanticStatus, refreshSemanticStatus } from '@/store/semantic-search'

import { useRefreshHotkey } from '../hooks/use-refresh-hotkey'
import { PageSearchShell } from '../page-search-shell'
import type { SetStatusbarItemGroup } from '../shell/statusbar-controls'

import { NoteBlocksPreview } from './note-blocks-preview'
import { NoteEditor } from './note-editor'
import { NoteLearnPanel } from './note-learn-panel'
import { NoteLinksPanel, useRelatedNotes } from './note-links-panel'
import { SemanticResultList, SemanticSetup, useSemanticResults } from './semantic-results'
import { NotesTagFilter } from './tag-filter'

const dateFormat = localeDateFormat({ day: 'numeric', month: 'short', year: 'numeric' })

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
  const [semantic, setSemantic] = useState(false)
  const [editing, setEditing] = useState(false)
  const [reading, setReading] = useState(false)
  const semanticStatus = useStore($semanticStatus)
  const [selected, setSelected] = useState<HermesNoteFile | null>(null)
  // Notes walked through by links, oldest first; picking one from a list starts over.
  const [trail, setTrail] = useState<HermesNoteFile[]>([])
  const profile = normalizeProfileKey(newChatProfile ?? gatewayProfile)
  const dir = dirs[directionBoardSlug(profile)] ?? null

  useEffect(() => {
    void loadNotes(profile)

    // A folder chosen before the agent learned about it (older versions) is registered now.
    if (dir) {
      void syncNotesLibrary(profile, dir)
    }
  }, [profile, dir])

  useRefreshHotkey(() => void loadNotes(profile))

  const visible = useMemo(() => filterNotes(state.notes, query, chipTags), [chipTags, query, state.notes])

  const tags = useMemo(() => tagCounts(state.notes), [state.notes])

  // Search by meaning: the words of the query are the question, `#tags` and chips still filter.
  const parsed = useMemo(() => parseNotesQuery(query), [query])
  const semanticText = parsed.words.join(' ')
  const semanticReady = semantic && Boolean(semanticStatus?.installed)
  const semanticState = useSemanticResults(dir, semanticText, semanticReady)

  useEffect(() => {
    if (semantic) {
      void refreshSemanticStatus()
    }
  }, [semantic])

  const semanticResults = useMemo(() => {
    const tagsByPath = new Map(state.notes.map(file => [file.path, file.tags ?? []]))

    return semanticState.results.filter(result => {
      const own = tagsByPath.get(result.path) ?? []

      return (
        parsed.tags.every(tag => own.some(candidate => candidate.startsWith(tag))) &&
        !parsed.without.some(tag => own.includes(tag)) &&
        chipTags.every(tag => own.includes(tag))
      )
    })
  }, [chipTags, parsed.tags, parsed.without, semanticState.results, state.notes])

  const noteFile = (result: { file: string; path: string }): HermesNoteFile =>
    state.notes.find(file => file.path === result.path) ?? {
      folder: '',
      mtimeMs: 0,
      name: result.file,
      path: result.path,
      size: 0,
      tags: []
    }

  const open = (file: HermesNoteFile | null) => {
    setTrail([])
    setSelected(file)
  }

  const openResult = (result: { file: string; path: string }) => open(noteFile(result))

  const follow = (result: { file: string; path: string }) => {
    if (selected) {
      setTrail([...trail, selected])
    }

    setSelected(noteFile(result))
  }

  const back = () => {
    setSelected(trail.at(-1) ?? null)
    setTrail(trail.slice(0, -1))
  }

  const createLinked = async (name: string) => {
    if (dir) {
      const created = await window.hermesDesktop.notes.create(dir, name, `# ${name}\n`)

      await loadNotes(profile)
      follow({ file: created.name, path: created.path })
      setEditing(true)
    }
  }

  // A note picked on the search page.
  const noteToOpen = useStore($noteToOpen)

  useEffect(() => {
    if (noteToOpen?.direction === directionBoardSlug(profile)) {
      setEditing(false)
      openResult(noteToOpen)
      $noteToOpen.set(null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteToOpen, profile])

  const showSemantic = semantic && Boolean(dir) && (!semanticStatus?.installed || Boolean(semanticText))

  const toggleTag = (tag: string) =>
    setChipTags(current => (current.includes(tag) ? current.filter(item => item !== tag) : [...current, tag]))

  const choose = () =>
    void chooseNotesFolder(profile, copy.chooseTitle).catch(err => notifyError(err, copy.chooseFailed))

  // What the list shows, in its order: the reader turns to the note before and after.
  const listed = showSemantic ? semanticResults.map(noteFile) : visible
  const at = listed.findIndex(file => file.path === selected?.path)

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
      searchPlaceholder={semantic ? copy.semanticPlaceholder : copy.search}
      searchTrailingAction={
        <>
          <Button
            aria-label={copy.semantic}
            aria-pressed={semantic}
            className={cn(
              'hover:bg-transparent hover:text-foreground',
              semantic ? 'text-primary' : 'text-(--ui-text-tertiary)'
            )}
            onClick={() => setSemantic(on => !on)}
            size="icon-xs"
            title={copy.semantic}
            type="button"
            variant="ghost"
          >
            <Codicon name="sparkle" size="0.875rem" />
          </Button>
          <NotesTagFilter counts={tags} onClear={() => setChipTags([])} onToggle={toggleTag} selected={chipTags} />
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
        </>
      }
      searchValue={query}
      tabs={
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <h1 className="text-sm font-semibold tracking-wide whitespace-nowrap text-(--ui-text-secondary) uppercase">
            {copy.title} · {profile}
          </h1>
          {dir && (
            <>
              <Button onClick={choose} size="xs" title={dir} variant="text">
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
          selected && !editing ? 'grid-cols-[minmax(13rem,17rem)_minmax(0,1fr)]' : 'grid-cols-1'
        )}
      >
        <div className={cn('min-h-0 overflow-y-auto px-3 pb-6', editing && 'hidden')}>
          {!dir && (
            <div className="mx-auto flex max-w-md flex-col items-start gap-2 pt-10">
              <p className="text-sm text-(--ui-text-secondary)">{copy.hint}</p>
              <Button onClick={choose} size="sm" variant="secondary">
                {copy.chooseFolder}
              </Button>
            </div>
          )}

          {showSemantic &&
            (semanticStatus?.installed ? (
              <SemanticResultList onOpen={openResult} results={semanticResults} state={semanticState} />
            ) : (
              <SemanticSetup />
            ))}

          {dir && !showSemantic && (state.status === 'loading' || state.status === 'idle') && (
            <PageLoader className="h-auto min-h-48" label={copy.previewLoading} />
          )}

          {dir && !showSemantic && state.status === 'error' && (
            <p className="pt-4 text-sm text-destructive">
              {copy.loadFailed} {state.error}
            </p>
          )}

          {dir && !showSemantic && state.status === 'ready' && state.notes.length === 0 && (
            <p className="pt-6 text-sm text-(--ui-text-tertiary)">{copy.empty}</p>
          )}

          {dir && !showSemantic && state.notes.length > 0 && visible.length === 0 && (
            <p className="pt-6 text-sm text-(--ui-text-tertiary)">{copy.noMatches}</p>
          )}

          <ul className={cn('flex flex-col pt-1', showSemantic && 'hidden')}>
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
                  onClick={() => open(file)}
                  title={file.path}
                  type="button"
                >
                  {file.folder && <span className="text-(--ui-text-tertiary)">{file.folder}/</span>}
                  {file.name}
                </button>
                {file.authors && file.authors.length > 0 && (
                  <span
                    aria-label={copy.writtenBy(authorNames(file.authors))}
                    className="shrink-0 text-primary/60"
                    role="img"
                    title={copy.writtenBy(authorNames(file.authors))}
                  >
                    <Codicon name="sparkle" size="0.75rem" />
                  </span>
                )}
                {!selected && (
                  <span className="shrink-0 text-xs text-(--ui-text-tertiary)">
                    {dateFormat().format(new Date(file.mtimeMs))}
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
                    <IconAction
                      icon="folder-opened"
                      label={copy.reveal}
                      onClick={() => act(() => window.hermesDesktop.notes.reveal(file.path))}
                    />
                  </span>
                )}
              </li>
            ))}
          </ul>

          {state.truncated && <p className="pt-2 text-xs text-(--ui-text-tertiary)">{copy.truncated}</p>}
        </div>

        {selected &&
          (editing ? (
            <NoteEditor
              file={selected}
              key={selected.path}
              notes={state.notes}
              onClose={() => setEditing(false)}
              onSaved={() => void loadNotes(profile)}
            />
          ) : (
            <NotePreview
              act={act}
              dir={dir}
              file={selected}
              key={selected.path}
              notes={state.notes}
              onBack={trail.length > 0 ? back : undefined}
              onClose={() => open(null)}
              onCreate={createLinked}
              onEdit={() => setEditing(true)}
              onFollow={follow}
              onNext={at >= 0 && at < listed.length - 1 ? () => open(listed[at + 1]) : undefined}
              onPrev={at > 0 ? () => open(listed[at - 1]) : undefined}
              onRead={setReading}
              profile={profile}
              reading={reading}
            />
          ))}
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
  dir,
  file,
  notes,
  onBack,
  onClose,
  onCreate,
  onEdit,
  onFollow,
  onNext,
  onPrev,
  onRead,
  profile,
  reading
}: {
  act: (run: () => Promise<{ error?: string; ok: boolean }>) => void
  dir: null | string
  file: HermesNoteFile
  notes: HermesNoteFile[]
  onBack?: () => void
  onClose: () => void
  onCreate: (name: string) => Promise<void>
  onEdit: () => void
  onFollow: (note: { file: string; path: string }) => void
  onNext?: () => void
  onPrev?: () => void
  onRead: (reading: boolean) => void
  profile: string
  reading: boolean
}) {
  const copy = useI18n().t.directionNotes
  const cardCopy = useI18n().t.direction
  const readerCopy = useI18n().t.reader
  const [state, setState] = useState<{ authors?: string[][]; error?: string; text?: string; truncated?: boolean }>({})
  const [version, setVersion] = useState(0)
  const [learning, setLearning] = useState(false)
  const related = useRelatedNotes(dir, file.path, version)
  const scroller = useRef<HTMLDivElement>(null)
  const textBox = useRef<HTMLDivElement>(null)

  // Leaving the page with the reader open must not bring it back with the next note.
  useEffect(() => offerToRead(() => onRead(true)), [onRead])

  useEffect(() => {
    let live = true

    const load = async () => {
      try {
        return { ...(await window.hermesDesktop.notes.read(file.path)), truncated: false }
      } catch {
        // Too large for the editor: its beginning, without the authors.
        return { ...(await window.hermesDesktop.readFileText(file.path)), authors: [] }
      }
    }

    load().then(
      result => live && setState({ authors: result.authors, text: result.text, truncated: result.truncated }),
      (err: unknown) => live && setState({ error: err instanceof Error ? err.message : String(err) })
    )

    return () => {
      live = false
    }
  }, [file.path, version])

  const stopReading = useCallback(
    (block: number) => {
      onRead(false)

      if (scroller.current && textBox.current) {
        showBlock(scroller.current, textBox.current, block)
      }
    },
    [onRead]
  )

  const { body, skipped } = withoutHeader(state.text ?? '')
  const others = authorNames((state.authors ?? []).flat())
  const authors = state.authors?.slice(skipped)
  const linked = linkNotes(body, related?.links_to.map(note => note.link) ?? [])

  const onTextClick = (event: React.MouseEvent) => {
    const name = noteLinkAt(event.target)

    if (name === null) {
      return
    }

    event.preventDefault()

    const target = related?.links_to.find(note => note.link === name)

    if (target) {
      onFollow(target)
    }
  }

  useEffect(() => {
    // An open dialog above takes Escape for itself (and marks it handled).
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && !event.defaultPrevented && onClose()

    window.addEventListener('keydown', onKey)

    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const links = state.text !== undefined && related && (
    <NoteLinksPanel
      file={file}
      notes={notes}
      onCreate={name => {
        // A new note opens in the editor, which the reader would hide.
        onRead(false)

        return onCreate(name)
      }}
      onLinked={() => setVersion(current => current + 1)}
      onOpen={onFollow}
      related={related}
    />
  )

  return (
    <aside className="flex min-h-0 min-w-0 flex-col border-l border-(--ui-stroke-tertiary)">
      <header className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2">
        {onBack && (
          <Button aria-label={copy.links.back} onClick={onBack} size="icon-xs" title={copy.links.back} variant="ghost">
            <Codicon name="arrow-left" size="0.875rem" />
          </Button>
        )}
        <div className="min-w-32 flex-1">
          <h2 className="truncate text-sm font-semibold" onDoubleClick={() => onRead(true)}>
            {file.name}
          </h2>
          {file.folder && <p className="truncate text-[0.6875rem] text-(--ui-text-tertiary)">{file.folder}</p>}
        </div>
        <div className="flex items-center gap-1">
          <IconAction icon="book" label={readerCopy.read} onClick={() => onRead(true)} />
          <IconAction icon="edit" label={copy.editor.edit} onClick={onEdit} />
          <IconAction
            disabled={state.text === undefined}
            icon="checklist"
            label={cardCopy.makeCard}
            onClick={() => beginNewCard(profile, noteCardDraft(file, state.text ?? ''))}
          />
          <IconAction
            disabled={state.text === undefined || state.truncated}
            icon="mortar-board"
            label={copy.learn.button}
            onClick={() => setLearning(current => !current)}
          />
          <CopyButton
            appearance="icon"
            buttonSize="icon-xs"
            disabled={state.text === undefined}
            label={copy.copyText}
            text={state.text ?? ''}
          />
          <IconAction
            icon="folder-opened"
            label={copy.reveal}
            onClick={() => act(() => window.hermesDesktop.notes.reveal(file.path))}
          />
          <Button
            onClick={() => act(() => window.hermesDesktop.notes.open(file.path, 'ia-writer'))}
            size="xs"
            variant="ghost"
          >
            {copy.openInWriter}
          </Button>
          <IconAction icon="close" label={copy.closePreview} onClick={onClose} />
        </div>
      </header>

      {reading && !state.error && (
        <Reader
          footer={links}
          id={file.path}
          onBack={onBack}
          onClose={stopReading}
          onNext={onNext}
          onPrev={onPrev}
          onTextClick={onTextClick}
          startAt={scroller.current && textBox.current ? topBlock(scroller.current, textBox.current) : 0}
          title={file.name}
        >
          {state.text !== undefined && (
            <>
              {others && <div className="reader-note">{copy.writtenBy(others)}</div>}
              <NoteBlocksPreview authors={authors} text={linked} />
              {state.truncated && <p className="reader-note">{copy.previewTruncated}</p>}
            </>
          )}
        </Reader>
      )}

      {learning && state.text !== undefined && !state.truncated && (
        <NoteLearnPanel
          file={file}
          key={file.path}
          onClose={() => setLearning(false)}
          onTagged={() => setVersion(current => current + 1)}
          text={state.text}
        />
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6" ref={scroller}>
        {state.error && (
          <p className="text-sm text-destructive">
            {copy.previewFailed} {state.error}
          </p>
        )}
        {!state.error && state.text === undefined && (
          <p className="text-sm text-(--ui-text-tertiary)">{copy.previewLoading}</p>
        )}
        {state.text !== undefined && (
          <div className="[&_a[href^='#no-note:']]:text-(--ui-text-tertiary)" onClick={onTextClick}>
            {others && <p className="mb-2 text-xs text-(--ui-text-tertiary)">{copy.writtenBy(others)}</p>}
            {/* Apart from the text: the reader leaves it out, and finds its place by counting the blocks after it. */}
            {skipped > 0 && (
              <CompactMarkdown
                className="mb-2 text-sm text-foreground"
                text={state.text.split('\n').slice(0, skipped).join('\n')}
              />
            )}
            <div ref={textBox}>
              {others ? (
                <NoteBlocksPreview authors={authors} text={linked} />
              ) : (
                <CompactMarkdown className="text-sm text-foreground" text={linked} />
              )}
            </div>
          </div>
        )}
        {state.truncated && <p className="pt-3 text-xs text-(--ui-text-tertiary)">{copy.previewTruncated}</p>}
        {links}
      </div>
    </aside>
  )
}
