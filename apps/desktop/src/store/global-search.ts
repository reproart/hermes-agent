import { atom } from 'nanostores'

import { getSemanticStatus, searchDocuments, searchNotesByMeaning, searchSessions } from '@/hermes'
import { filterNotes } from '@/lib/notes-filter'
import {
  cardHit,
  type CardSearchRow,
  chatHit,
  documentHits,
  feedHit,
  type FeedSearchRow,
  noteHits,
  noteNameHit,
  type SearchHit,
  type SearchSource
} from '@/lib/search-hits'

import { $notesDirs } from './direction-notes'

/**
 * One search over the cards, notes, chats and feeds of every direction, and the user's documents. Each source answers on its own:
 * a slow or failing one never holds back the others. The query and what it found stay when the page is
 * closed, so coming back from a result shows the same list.
 */

export interface SearchSection {
  error: null | string
  hits: SearchHit[]
  loading: boolean
}

export interface SearchState {
  /** Documents that are not read yet, so not found either. */
  documentsWaiting: number
  /** The notes were matched by file name only, because the local model is not installed. */
  notesByNameOnly: boolean
  query: string
  sections: Record<SearchSource, SearchSection>
}

const LIMIT = 20
const DEBOUNCE_MS = 300
export const MIN_QUERY = 2

const idle: SearchSection = { error: null, hits: [], loading: false }

const emptyState = (query = ''): SearchState => ({
  documentsWaiting: 0,
  notesByNameOnly: false,
  query,
  sections: { cards: idle, chats: idle, documents: idle, feeds: idle, notes: idle }
})

export const $search = atom<SearchState>(emptyState())

const get = <T>(path: string) => window.hermesDesktop.api<{ results: T[] }>({ path })
const params = (query: string) => `q=${encodeURIComponent(query)}&limit=${LIMIT}`

async function searchCards(query: string) {
  return (await get<CardSearchRow>(`/api/plugins/kanban/search?${params(query)}`)).results.map(cardHit)
}

async function searchChats(query: string) {
  return (await searchSessions(query, true)).results.map(chatHit)
}

async function searchFeeds(query: string) {
  return (await get<FeedSearchRow>(`/api/plugins/feeds/search?${params(query)}`)).results.map(feedHit)
}

/** Each notes folder once, with the first direction that uses it. */
function notesFolders(): { dir: string; direction: string }[] {
  const seen = new Set<string>()

  return Object.entries($notesDirs.get())
    .map(([direction, dir]) => ({ dir, direction }))
    .filter(({ dir }) => !seen.has(dir) && seen.add(dir))
}

async function searchNotes(query: string): Promise<{ byNameOnly: boolean; hits: SearchHit[] }> {
  const folders = notesFolders()

  if (!folders.length) {
    return { byNameOnly: false, hits: [] }
  }

  const { installed } = await getSemanticStatus()

  const answers = await Promise.allSettled(
    folders.map(async ({ dir, direction }) => {
      if (installed) {
        return { direction, names: [], results: (await searchNotesByMeaning(dir, query, LIMIT)).results }
      }

      const { error, notes } = await window.hermesDesktop.notes.list(dir)

      if (error) {
        throw new Error(error)
      }

      return { direction, names: filterNotes(notes, query), results: [] }
    })
  )

  const ok = answers.flatMap(answer => (answer.status === 'fulfilled' ? [answer.value] : []))
  const failed = answers.find(answer => answer.status === 'rejected')

  // A folder that is away (iCloud not mounted) matters only when there is no other.
  if (!ok.length && failed) {
    throw failed.reason
  }

  const hits = installed
    ? noteHits(ok)
    : ok.flatMap(({ direction, names }) => names.map(file => noteNameHit(direction, file)))

  return { byNameOnly: !installed, hits: hits.slice(0, LIMIT) }
}

let token = 0
let timer: ReturnType<typeof setTimeout> | undefined

function setSection(source: SearchSource, section: SearchSection, patch: Partial<SearchState> = {}) {
  const state = $search.get()

  $search.set({ ...state, ...patch, sections: { ...state.sections, [source]: section } })
}

function run(query: string, mine: number) {
  const settle = (source: SearchSource, answer: Promise<{ hits: SearchHit[]; patch?: Partial<SearchState> }>) =>
    answer.then(
      ({ hits, patch }) => mine === token && setSection(source, { error: null, hits, loading: false }, patch),
      (err: unknown) =>
        mine === token &&
        setSection(source, { error: err instanceof Error ? err.message : String(err), hits: [], loading: false })
    )

  const plain = (hits: Promise<SearchHit[]>) => hits.then(found => ({ hits: found }))

  return Promise.all([
    settle('cards', plain(searchCards(query))),
    settle('chats', plain(searchChats(query))),
    settle(
      'documents',
      searchDocuments(query, LIMIT).then(({ results, waiting }) => ({
        hits: documentHits(results),
        patch: { documentsWaiting: waiting }
      }))
    ),
    settle('feeds', plain(searchFeeds(query))),
    settle(
      'notes',
      searchNotes(query).then(({ byNameOnly, hits }) => ({ hits, patch: { notesByNameOnly: byNameOnly } }))
    )
  ])
}

/** Search as the user types. What is on screen stays until the new answer of each source arrives. */
export function setSearchQuery(query: string) {
  const mine = ++token
  const wanted = query.trim()

  clearTimeout(timer)

  if (wanted.length < MIN_QUERY) {
    $search.set(emptyState(query))

    return
  }

  const { sections, ...state } = $search.get()
  const loading = (section: SearchSection): SearchSection => ({ ...section, error: null, loading: true })

  $search.set({
    ...state,
    query,
    sections: {
      cards: loading(sections.cards),
      chats: loading(sections.chats),
      documents: loading(sections.documents),
      feeds: loading(sections.feeds),
      notes: loading(sections.notes)
    }
  })
  timer = setTimeout(() => void run(wanted, mine), DEBOUNCE_MS)
}
