import { atom } from 'nanostores'

import {
  type BoardColumn,
  cardChatPrompt,
  type CardOwner,
  directionBoardSlug,
  type DirectionCard,
  openCards
} from '@/lib/direction-cards'

/**
 * Cards of the current direction (a Hermes profile) for the new-chat start
 * screen. Backed by the kanban plugin API; the board slug is the profile name.
 * The REST goes to the primary backend on purpose: kanban lives in the shared
 * Hermes root, so no per-profile backend has to be spawned just to list cards.
 */

const KANBAN = '/api/plugins/kanban'

export interface DirectionState {
  cards: DirectionCard[]
  error: null | string
  profile: string
  status: 'error' | 'idle' | 'loading' | 'ready'
}

export const $direction = atom<DirectionState>({ cards: [], error: null, profile: '', status: 'idle' })

/** Card whose chat is about to be created; bound to the session on first send. */
export const $pendingCardChat = atom<null | { board: string; taskId: string }>(null)

const api = <T>(path: string, method = 'GET', body?: unknown) => window.hermesDesktop.api<T>({ body, method, path })

const boardQuery = (profile: string) => `board=${encodeURIComponent(directionBoardSlug(profile))}`

const ensuredBoards = new Set<string>()

async function ensureBoard(profile: string) {
  const slug = directionBoardSlug(profile)

  if (ensuredBoards.has(slug)) {
    return
  }

  // Idempotent on the server: an existing slug returns the existing board.
  await api(`${KANBAN}/boards`, 'POST', { name: slug, slug })
  ensuredBoards.add(slug)
}

let loadToken = 0

export async function loadDirection(profile: string) {
  const token = ++loadToken
  const previous = $direction.get()

  $direction.set({
    cards: previous.profile === profile ? previous.cards : [],
    error: null,
    profile,
    status: previous.profile === profile && previous.status === 'ready' ? 'ready' : 'loading'
  })

  try {
    await ensureBoard(profile)
    const board = await api<{ columns: BoardColumn[] }>(`${KANBAN}/board?${boardQuery(profile)}`)

    if (token === loadToken) {
      $direction.set({ cards: openCards(board.columns), error: null, profile, status: 'ready' })
    }
  } catch (err) {
    if (token === loadToken) {
      $direction.set({
        cards: [],
        error: err instanceof Error ? err.message : String(err),
        profile,
        status: 'error'
      })
    }
  }
}

const refresh = () => loadDirection($direction.get().profile)

export async function createCard(profile: string, title: string, owner: CardOwner) {
  const text = title.trim()

  if (!text) {
    return
  }

  await ensureBoard(profile)
  await api(`${KANBAN}/tasks?${boardQuery(profile)}`, 'POST', {
    // The direction's own profile is the agent that works on it.
    ...(owner === 'agent' ? { assignee: directionBoardSlug(profile) } : {}),
    title: text
  })
  await refresh()
}

export async function setCardOwner(profile: string, card: DirectionCard, owner: CardOwner) {
  await api(`${KANBAN}/tasks/${encodeURIComponent(card.id)}?${boardQuery(profile)}`, 'PATCH', {
    // An empty assignee unassigns: the card stays on the board, no worker runs it.
    assignee: owner === 'agent' ? directionBoardSlug(profile) : '',
    ...(owner === 'agent' && card.status !== 'ready' ? { status: 'ready' } : {})
  })
  await refresh()
}

export async function completeCard(profile: string, card: DirectionCard) {
  await api(`${KANBAN}/tasks/${encodeURIComponent(card.id)}?${boardQuery(profile)}`, 'PATCH', { status: 'done' })
  await refresh()
}

/** What the composer should start with when a card's chat is opened for the first time. */
export function beginCardChat(profile: string, card: DirectionCard): string {
  $pendingCardChat.set({ board: directionBoardSlug(profile), taskId: card.id })

  return cardChatPrompt(card)
}

/** Called once the new session has a stored id: pins it to the pending card. */
export async function linkPendingCardChat(storedSessionId: string) {
  const pending = $pendingCardChat.get()

  if (!pending) {
    return
  }

  $pendingCardChat.set(null)

  try {
    await api(
      `${KANBAN}/tasks/${encodeURIComponent(pending.taskId)}?board=${encodeURIComponent(pending.board)}`,
      'PATCH',
      { chat_session_id: storedSessionId }
    )
    await refresh()
  } catch {
    // Linking is best-effort; the chat itself is unaffected.
  }
}
