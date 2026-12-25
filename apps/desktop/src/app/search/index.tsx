import { useStore } from '@nanostores/react'
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useI18n } from '@/i18n'
import { formatDue, localDate } from '@/lib/due-dates'
import {
  CheckCircle2,
  CircleIcon,
  FileSearch,
  FileText,
  type IconComponent,
  Loader2,
  MessageCircle,
  Rss
} from '@/lib/icons'
import { localeDateFormat } from '@/lib/locale-format'
import type { DocumentHit, SearchHit, SearchSource } from '@/lib/search-hits'
import { cn } from '@/lib/utils'
import { $search, MIN_QUERY, type SearchSection, setSearchQuery } from '@/store/global-search'
import { notifyError } from '@/store/notifications'
import { $cardToOpen, $feedItemToOpen, $noteToOpen } from '@/store/open-target'
import { $newChatProfile } from '@/store/profile'
import { $connection } from '@/store/session'

import { OverlayView } from '../overlays/overlay-view'
import { FEEDS_ROUTE, NEW_CHAT_ROUTE, NOTES_ROUTE, sessionRoute } from '../routes'

import { DocumentsPanel } from './documents-panel'
import { ReferenceSection } from './reference-section'

/** Rows shown per source before "show all". */
const PREVIEW = 5

const SOURCES: readonly SearchSource[] = ['cards', 'notes', 'documents', 'chats', 'feeds']

const ICONS: Record<SearchSource, IconComponent> = {
  cards: CircleIcon,
  chats: MessageCircle,
  documents: FileSearch,
  feeds: Rss,
  notes: FileText
}

const dateFormat = localeDateFormat({ day: 'numeric', month: 'short', year: 'numeric' })

/** Point the page at the thing itself and say which page that is. */
function target(hit: Exclude<SearchHit, DocumentHit>): string {
  switch (hit.source) {
    case 'cards':
      $newChatProfile.set(hit.direction)
      $cardToOpen.set({ direction: hit.direction, id: hit.id })

      return NEW_CHAT_ROUTE

    case 'chats':
      return sessionRoute(hit.sessionId)

    case 'feeds':
      $newChatProfile.set(hit.direction)
      $feedItemToOpen.set({ direction: hit.direction, item: hit.item })

      return FEEDS_ROUTE

    case 'notes':
      $newChatProfile.set(hit.direction)
      $noteToOpen.set({ direction: hit.direction, file: hit.file, path: hit.path })

      return NOTES_ROUTE
  }
}

/** ↓/↑ walk from the field through the results; Enter opens the focused one (it is a button). */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
    return
  }

  const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-search-stop]')]
  const at = stops.indexOf(document.activeElement as HTMLElement)
  const next = stops[at + (event.key === 'ArrowDown' ? 1 : -1)]

  if (next) {
    event.preventDefault()
    next.focus()
  }
}

/** One search over the cards, notes, chats and feeds of every direction, and the user's documents. */
export function SearchView({ onClose }: { onClose: () => void }) {
  const copy = useI18n().t.globalSearch
  const state = useStore($search)
  const navigate = useNavigate()
  const input = useRef<HTMLInputElement>(null)
  const [folders, setFolders] = useState(false)
  // Folders of another computer cannot be chosen from here, nor its files opened.
  const remote = useStore($connection)?.mode === 'remote'

  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])

  const open = (hit: SearchHit) => {
    if (hit.source === 'documents') {
      void window.hermesDesktop.documents.open(hit.path).catch(err => notifyError(err, copy.documents.openFailed))
    } else {
      navigate(target(hit))
    }
  }

  const active = state.query.trim().length >= MIN_QUERY
  const sections = Object.values(state.sections)
  const nothing = active && sections.every(section => !section.loading && !section.error && !section.hits.length)

  return (
    <OverlayView onClose={onClose}>
      <div
        className="mx-auto flex h-full min-h-0 w-full max-w-3xl flex-col gap-4 px-6 pt-[calc(var(--titlebar-height)+1rem)]"
        onKeyDown={moveFocus}
      >
        <div className="flex items-center justify-between gap-2 pr-8">
          <h1 className="text-lg font-semibold">{copy.title}</h1>
          {!remote && (
            <Button aria-pressed={folders} onClick={() => setFolders(!folders)} size="sm" variant="text">
              {folders ? copy.documents.close : copy.documents.open}
            </Button>
          )}
        </div>
        <Input
          aria-label={copy.title}
          data-search-stop
          onChange={event => {
            setFolders(false)
            setSearchQuery(event.target.value)
          }}
          placeholder={copy.placeholder}
          ref={input}
          value={state.query}
        />
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pb-8">
          {folders && (
            <>
              <DocumentsPanel />
              <ReferenceSection />
            </>
          )}
          {!active && !folders && <p className="text-sm text-(--ui-text-tertiary)">{copy.hint}</p>}
          {nothing && !folders && <p className="py-6 text-center text-sm text-(--ui-text-secondary)">{copy.nothing}</p>}
          {active &&
            !folders &&
            SOURCES.map(source => (
              <Section
                hint={
                  source === 'notes' && state.notesByNameOnly
                    ? copy.notesByName
                    : source === 'documents' && state.documentsWaiting
                      ? copy.documents.waiting(state.documentsWaiting)
                      : undefined
                }
                key={source}
                onOpen={open}
                section={state.sections[source]}
                source={source}
              />
            ))}
        </div>
      </div>
    </OverlayView>
  )
}

function Section({
  hint,
  onOpen,
  section,
  source
}: {
  hint?: string
  onOpen: (hit: SearchHit) => void
  section: SearchSection
  source: SearchSource
}) {
  const copy = useI18n().t.globalSearch
  const [all, setAll] = useState(false)
  const { error, hits, loading } = section

  if (!hits.length && !loading && !error) {
    return null
  }

  return (
    <section aria-label={copy.sources[source]} className="flex flex-col gap-1">
      <h2 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-(--ui-text-secondary) uppercase">
        {copy.sources[source]}
        {hits.length > 0 && <span className="text-(--ui-text-tertiary)">{hits.length}</span>}
        {loading && <Loader2 className="size-3 animate-spin text-(--ui-text-tertiary)" />}
      </h2>
      {hint && <p className="text-[0.6875rem] text-(--ui-text-tertiary)">{hint}</p>}
      {error && (
        <p className="text-xs text-destructive">
          {copy.failed} {error}
        </p>
      )}
      <ul className={cn('flex flex-col', loading && 'opacity-60')}>
        {(all ? hits : hits.slice(0, PREVIEW)).map(hit => (
          <li key={hit.key}>
            <HitRow hit={hit} onOpen={() => onOpen(hit)} />
          </li>
        ))}
      </ul>
      {!all && hits.length > PREVIEW && (
        <Button className="self-start" data-search-stop onClick={() => setAll(true)} size="xs" variant="text">
          {copy.showAll(hits.length)}
        </Button>
      )}
    </section>
  )
}

function details(hit: SearchHit, today: string, pages: (list: string) => string): string {
  switch (hit.source) {
    case 'cards':
      return hit.due && !hit.done ? formatDue(hit.due, today) : ''

    case 'chats':
      return hit.started ? dateFormat().format(new Date(hit.started * 1000)) : ''

    case 'documents':
      return hit.pages.length ? pages([...hit.pages].sort((a, b) => a - b).join(', ')) : ''

    case 'feeds':
      return hit.item.feed_title

    case 'notes':
      return ''
  }
}

function HitRow({ hit, onOpen }: { hit: SearchHit; onOpen: () => void }) {
  const done = hit.source === 'cards' && hit.done
  const Icon = done ? CheckCircle2 : ICONS[hit.source]
  const meta = details(hit, localDate(new Date()), useI18n().t.globalSearch.documents.pages)

  return (
    <button
      className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none hover:bg-(--chrome-action-hover) focus-visible:bg-(--chrome-action-hover)"
      data-search-stop
      onClick={onOpen}
      type="button"
    >
      <Icon className="mt-0.5 size-4 shrink-0 text-(--ui-text-tertiary)" />
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate text-sm', done && 'text-(--ui-text-tertiary) line-through')}>
          {hit.title}
        </span>
        {hit.snippet && <span className="line-clamp-2 text-xs text-(--ui-text-secondary)">{hit.snippet}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-2 pt-0.5 text-[0.6875rem] text-(--ui-text-tertiary)">
        {meta && <span className="max-w-40 truncate">{meta}</span>}
        {hit.direction && <span className="rounded-sm bg-(--ui-bg-quaternary) px-1.5">{hit.direction}</span>}
      </span>
    </button>
  )
}
