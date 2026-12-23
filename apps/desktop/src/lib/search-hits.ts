/** One shape for everything the search page finds, whatever it was found in. */

import type { HermesNoteFile } from '@/global'
import { cardOwner } from '@/lib/direction-cards'
import type { FeedItem } from '@/lib/feeds'
import type { DocumentSearchRow, SemanticResult, SessionSearchResult } from '@/types/hermes'

export type SearchSource = 'cards' | 'chats' | 'documents' | 'feeds' | 'notes'

interface HitBase {
  /** Profile slug it belongs to ('' when unknown). */
  direction: string
  /** Unique within its source. */
  key: string
  snippet: string
  title: string
}

export interface CardHit extends HitBase {
  done: boolean
  due: null | string
  id: string
  owner: 'agent' | 'me'
  source: 'cards'
}

export interface NoteHit extends HitBase {
  file: string
  path: string
  source: 'notes'
}

export interface ChatHit extends HitBase {
  sessionId: string
  source: 'chats'
  started: null | number
}

export interface FeedHit extends HitBase {
  item: FeedItem
  source: 'feeds'
}

export interface DocumentHit extends HitBase {
  /** Where it was found, best first; empty for a document without pages. */
  pages: number[]
  path: string
  source: 'documents'
}

export type SearchHit = CardHit | ChatHit | DocumentHit | FeedHit | NoteHit

const flat = (text: string, max = 200) => {
  const line = text.replace(/\s+/g, ' ').trim()

  return line.length > max ? `${line.slice(0, max).trimEnd()}…` : line
}

export interface CardSearchRow {
  assignee: null | string
  board: string
  due_date: null | string
  id: string
  snippet: string
  status: string
  title: string
}

export const cardHit = (row: CardSearchRow): CardHit => ({
  direction: row.board,
  done: row.status === 'done',
  due: row.due_date,
  id: row.id,
  key: `${row.board}:${row.id}`,
  owner: cardOwner(row),
  snippet: row.snippet,
  source: 'cards',
  title: row.title
})

/** Best section of each note, best notes first (a folder can be shared by directions and a note have many sections). */
export function noteHits(found: readonly { direction: string; results: readonly SemanticResult[] }[]): NoteHit[] {
  const seen = new Set<string>()

  return found
    .flatMap(({ direction, results }) => results.map(result => ({ direction, result })))
    .sort((a, b) => (b.result.relevance ?? 0) - (a.result.relevance ?? 0) || b.result.score - a.result.score)
    .filter(({ result }) => !seen.has(result.path) && seen.add(result.path))
    .map(({ direction, result }) => ({
      direction,
      file: result.file,
      key: result.path,
      path: result.path,
      snippet: flat(result.text),
      source: 'notes',
      title: result.file
    }))
}

/** One row per document, in the order of its best page. */
export function documentHits(rows: readonly DocumentSearchRow[]): DocumentHit[] {
  const hits = new Map<string, DocumentHit>()

  for (const { file, page, path, section, snippet } of rows) {
    const known = hits.get(path)

    if (known) {
      known.pages.push(...(page && !known.pages.includes(page) ? [page] : []))
    } else {
      hits.set(path, {
        direction: '',
        key: path,
        pages: page ? [page] : [],
        path,
        snippet: section ? `${section}: ${snippet}` : snippet,
        source: 'documents',
        title: file
      })
    }
  }

  return [...hits.values()]
}

export const noteNameHit = (direction: string, file: HermesNoteFile): NoteHit => ({
  direction,
  file: file.name,
  key: file.path,
  path: file.path,
  snippet: file.folder,
  source: 'notes',
  title: file.name
})

export function chatHit(row: SessionSearchResult): ChatHit {
  // The word search marks its matches >>>like this<<<.
  const snippet = flat(row.snippet.replace(/>>>|<<</g, ''))

  return {
    direction: row.profile ?? '',
    key: `${row.profile ?? ''}:${row.session_id}`,
    sessionId: row.session_id,
    snippet: row.title ? snippet : '',
    source: 'chats',
    started: row.session_started,
    title: row.title || snippet || row.session_id
  }
}

export interface FeedSearchRow {
  feed: string
  group: string
  id: number
  profile: string
  /** YYYY-MM-DD */
  published: string
  read: boolean
  snippet: string
  title: string
  url: string
}

export const feedHit = (row: FeedSearchRow): FeedHit => ({
  direction: row.profile,
  // Enough to show the preview at once; the Feeds page then loads the whole item.
  item: {
    author: '',
    feed_id: 0,
    feed_title: row.feed,
    group_name: row.group,
    id: row.id,
    published: Date.parse(row.published) / 1000 || 0,
    read: row.read,
    summary: row.snippet,
    title: row.title,
    url: row.url
  },
  key: `${row.profile}:${row.id}`,
  snippet: row.snippet,
  source: 'feeds',
  title: row.title
})
