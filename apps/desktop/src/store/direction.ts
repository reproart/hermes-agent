import { atom } from 'nanostores'

import {
  boardCards,
  type BoardColumn,
  cardChatPrompt,
  cardIsDone,
  type CardOwner,
  directionBoardSlug,
  type DirectionCard,
  isNotFoundError,
  movePriorities,
  reminderJobName,
  reminderPrompt,
  reminderSchedule,
  reorderPriorities
} from '@/lib/direction-cards'
import { localDate } from '@/lib/due-dates'
import type { RepeatRule } from '@/lib/repeat'

/**
 * Cards of the current direction (a Hermes profile) for the new-chat start
 * screen. Backed by the kanban plugin API; the board slug is the profile name.
 * The REST goes to the primary backend on purpose: kanban lives in the shared
 * Hermes root, so no per-profile backend has to be spawned just to list cards.
 *
 * Rule for every mutation: change the list locally first, then sync with the
 * server, and never blank a list that is already on screen because a request
 * failed — the failure is reported in `error` next to the intact list.
 */

const KANBAN = '/api/plugins/kanban'

export interface DirectionState {
  /** All non-archived cards: open ones first (most active on top), finished after. */
  cards: DirectionCard[]
  /** `status: 'error'` = nothing to show. `status: 'ready'` + error = a failed action/refresh on a list that is still shown. */
  error: null | string
  profile: string
  status: 'error' | 'idle' | 'loading' | 'ready'
}

export const $direction = atom<DirectionState>({ cards: [], error: null, profile: '', status: 'idle' })

/** Card whose chat is about to be created; bound to the session on first send. */
export const $pendingCardChat = atom<null | { board: string; taskId: string; title: string }>(null)

const SHOW_COMPLETED_KEY = 'hermes:direction:show-completed'

function readShowCompleted(): boolean {
  try {
    return window.localStorage.getItem(SHOW_COMPLETED_KEY) !== '0'
  } catch {
    return true
  }
}

/** Finished cards stay visible unless the user hides them. */
export const $showCompleted = atom(readShowCompleted())

export function setShowCompleted(show: boolean) {
  $showCompleted.set(show)

  try {
    window.localStorage.setItem(SHOW_COMPLETED_KEY, show ? '1' : '0')
  } catch {
    // Not persisted; still applies for this run.
  }
}

const api = <T>(path: string, method = 'GET', body?: unknown) => window.hermesDesktop.api<T>({ body, method, path })

const boardQuery = (profile: string) => `board=${encodeURIComponent(directionBoardSlug(profile))}`
const taskPath = (profile: string, id: string) => `${KANBAN}/tasks/${encodeURIComponent(id)}?${boardQuery(profile)}`

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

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
  const sameProfile = previous.profile === profile
  const hasList = sameProfile && previous.status === 'ready'

  $direction.set({
    cards: sameProfile ? previous.cards : [],
    error: null,
    profile,
    status: hasList ? 'ready' : 'loading'
  })

  try {
    await ensureBoard(profile)
    const board = await api<{ columns: BoardColumn[] }>(`${KANBAN}/board?${boardQuery(profile)}`)

    if (token === loadToken) {
      $direction.set({ cards: boardCards(board.columns, { showDone: true }), error: null, profile, status: 'ready' })
    }
  } catch (err) {
    if (token !== loadToken) {
      return
    }

    // A list that is already on screen stays; only a cold failure shows the fallback.
    $direction.set(
      hasList
        ? { ...$direction.get(), error: message(err), status: 'ready' }
        : { cards: [], error: message(err), profile, status: 'error' }
    )
  }
}

const refresh = () => loadDirection($direction.get().profile)

function setCards(update: (cards: DirectionCard[]) => DirectionCard[]) {
  const current = $direction.get()

  $direction.set({ ...current, cards: update(current.cards) })
}

const patchCard = (id: string, patch: Partial<DirectionCard>) =>
  setCards(cards => cards.map(card => (card.id === id ? { ...card, ...patch } : card)))

/** Apply `optimistic` now, run the request, then resync; a failed request is reported without losing the list. */
async function mutate(optimistic: () => void, request: () => Promise<unknown>) {
  optimistic()

  try {
    await request()
    await refresh()
  } catch (err) {
    // Resync so the list shows server truth, then surface what went wrong.
    await refresh()
    $direction.set({ ...$direction.get(), error: message(err) })
  }
}

export function createCard(profile: string, title: string, owner: CardOwner) {
  const text = title.trim()

  if (!text) {
    return Promise.resolve()
  }

  return mutate(
    () => undefined,
    async () => {
      await ensureBoard(profile)
      await api(`${KANBAN}/tasks?${boardQuery(profile)}`, 'POST', {
        // The direction's own profile is the agent that works on it.
        ...(owner === 'agent' ? { assignee: directionBoardSlug(profile) } : {}),
        title: text
      })
    }
  )
}

/**
 * Add a card from outside the board (an answer, a feed item, a note). Rejects when it was not saved,
 * so the caller keeps the text; the board on screen is refreshed only if it is this direction's.
 */
export async function addCard(
  profile: string,
  card: { body: string; due: null | string; owner: CardOwner; repeat?: null | RepeatRule; title: string }
) {
  await ensureBoard(profile)
  await api(`${KANBAN}/tasks?${boardQuery(profile)}`, 'POST', {
    ...(card.owner === 'agent' ? { assignee: directionBoardSlug(profile) } : {}),
    ...(card.body.trim() ? { body: card.body.trim() } : {}),
    ...(card.due ? { due_date: card.due } : {}),
    ...(card.repeat ? { repeat: card.repeat } : {}),
    title: card.title.trim()
  })

  if ($direction.get().profile === profile) {
    await refresh()
  }
}

export function setCardOwner(profile: string, card: DirectionCard, owner: CardOwner) {
  const assignee = owner === 'agent' ? directionBoardSlug(profile) : null
  const readyNow = owner === 'agent' && card.status !== 'ready' && !cardIsDone(card)

  return mutate(
    () => patchCard(card.id, { assignee, ...(readyNow ? { status: 'ready' } : {}) }),
    // An empty assignee unassigns: the card stays on the board, no worker runs it.
    () =>
      api(taskPath(profile, card.id), 'PATCH', { assignee: assignee ?? '', ...(readyNow ? { status: 'ready' } : {}) })
  )
}

/** Check/uncheck a card. Unchecking reopens it as `todo` (never straight to a running state). */
export function setCardDone(profile: string, card: DirectionCard, done: boolean) {
  const status = done ? 'done' : 'todo'

  return mutate(
    () => patchCard(card.id, { status }),
    () => api(taskPath(profile, card.id), 'PATCH', { status })
  )
}

/** Set the card's deadline ('YYYY-MM-DD'), or remove it with null. */
export function setCardDue(profile: string, card: DirectionCard, due: null | string) {
  return mutate(
    () => patchCard(card.id, { due_date: due, ...(due ? {} : { repeat: null }) }),
    () => api(taskPath(profile, card.id), 'PATCH', { due_date: due ?? '' })
  )
}

/** Make the card repeat, or stop it with null. A card without a deadline becomes due today. */
export function setCardRepeat(profile: string, card: DirectionCard, repeat: null | RepeatRule) {
  return mutate(
    () => patchCard(card.id, { repeat, ...(repeat && !card.due_date ? { due_date: localDate(new Date()) } : {}) }),
    () => api(taskPath(profile, card.id), 'PATCH', { repeat: repeat ?? '' })
  )
}

export function renameCard(profile: string, card: DirectionCard, title: string) {
  const text = title.trim()

  if (!text || text === card.title) {
    return Promise.resolve()
  }

  return mutate(
    () => patchCard(card.id, { title: text }),
    () => api(taskPath(profile, card.id), 'PATCH', { title: text })
  )
}

export function deleteCard(profile: string, card: DirectionCard) {
  return mutate(
    () => setCards(cards => cards.filter(c => c.id !== card.id)),
    () => api(taskPath(profile, card.id), 'DELETE')
  )
}

/** What the composer should start with when a card's chat is opened for the first time. */
export function beginCardChat(profile: string, card: DirectionCard): string {
  $pendingCardChat.set({ board: directionBoardSlug(profile), taskId: card.id, title: card.title.trim() })

  return cardChatPrompt(card)
}

/**
 * Called once the new session has a stored id: pins it to the pending card.
 * Only when the first message still is the card (the user may have cleared the
 * prefilled text and started something unrelated).
 */
export async function linkPendingCardChat(storedSessionId: string, firstMessage?: null | string) {
  const pending = $pendingCardChat.get()

  if (!pending) {
    return
  }

  $pendingCardChat.set(null)

  if (!(firstMessage ?? '').includes(pending.title)) {
    return
  }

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

export interface DeliveryTarget {
  home_target_set: boolean
  id: string
  name: string
}

export async function loadDeliveryTargets(): Promise<DeliveryTarget[]> {
  return (await api<{ targets: DeliveryTarget[] }>('/api/cron/delivery-targets')).targets
}

// Reminders run from the default profile's cron: the scheduler that is always
// ticking while the app (or its gateway) is up. Other profiles' cron dirs are
// only ticked while their own backend happens to be running.
const REMINDER_CRON_PROFILE = 'default'

const cronJobPath = (jobId: string) => `/api/cron/jobs/${encodeURIComponent(jobId)}?profile=${REMINDER_CRON_PROFILE}`

const removeCronJob = (jobId: string) => api(cronJobPath(jobId), 'DELETE').catch(() => undefined)

/** Set (or replace) the card's one-shot reminder: a cron job run by the model that delivers to `deliver`. */
export function setCardReminder(profile: string, card: DirectionCard, whenMs: number, deliver: string) {
  return mutate(
    () => patchCard(card.id, { reminder_at: Math.floor(whenMs / 1000), reminder_job_id: 'pending' }),
    async () => {
      if (card.reminder_job_id) {
        await removeCronJob(card.reminder_job_id)
      }

      const job = await api<{ id: string }>(`/api/cron/jobs?profile=${REMINDER_CRON_PROFILE}`, 'POST', {
        deliver,
        name: reminderJobName(card.title),
        prompt: reminderPrompt(card, directionBoardSlug(profile)),
        schedule: reminderSchedule(whenMs)
      })

      try {
        await api(taskPath(profile, card.id), 'PATCH', {
          reminder_at: Math.floor(whenMs / 1000),
          reminder_job_id: job.id
        })
      } catch (err) {
        // Don't leave a job nobody can see or cancel.
        await removeCronJob(job.id)
        throw err
      }
    }
  )
}

export function clearCardReminder(profile: string, card: DirectionCard) {
  return mutate(
    () => patchCard(card.id, { reminder_at: null, reminder_job_id: null }),
    async () => {
      if (card.reminder_job_id) {
        await removeCronJob(card.reminder_job_id)
      }

      await api(taskPath(profile, card.id), 'PATCH', { reminder_job_id: '' })
    }
  )
}

function applyPriorityChanges(profile: string, changes: { id: string; priority: number }[]) {
  if (!changes.length) {
    return Promise.resolve()
  }

  const priorities = new Map(changes.map(c => [c.id, c.priority]))

  return mutate(
    () =>
      setCards(cards =>
        // Re-sort the way the server will, so the card visibly moves right away.
        boardCards(
          [
            {
              name: 'all',
              tasks: cards.map(c => (priorities.has(c.id) ? { ...c, priority: priorities.get(c.id) ?? 0 } : c))
            }
          ],
          { showDone: true }
        )
      ),
    () => Promise.all(changes.map(c => api(taskPath(profile, c.id), 'PATCH', { priority: c.priority })))
  )
}

const openCardsNow = () => $direction.get().cards.filter(c => !cardIsDone(c))

/** Move an open card one step up (-1) or down (+1) in the priority order. */
export const moveCard = (profile: string, card: DirectionCard, step: -1 | 1) =>
  applyPriorityChanges(profile, movePriorities(openCardsNow(), card.id, step))

/** Drag and drop: put `card` into the slot `target` holds. */
export const dropCard = (profile: string, card: DirectionCard, target: DirectionCard) =>
  applyPriorityChanges(profile, reorderPriorities(openCardsNow(), card.id, target.id))

export function setCardBody(profile: string, card: DirectionCard, body: string) {
  if (body === (card.body ?? '')) {
    return Promise.resolve()
  }

  return mutate(
    () => patchCard(card.id, { body }),
    () => api(taskPath(profile, card.id), 'PATCH', { body })
  )
}

/** Archived cards leave the board for good (kanban keeps them; nothing lists them here). */
export function archiveCards(profile: string, cards: readonly DirectionCard[]) {
  const ids = new Set(cards.map(c => c.id))

  return mutate(
    () => setCards(all => all.filter(c => !ids.has(c.id))),
    () => Promise.all(cards.map(c => api(taskPath(profile, c.id), 'PATCH', { status: 'archived' })))
  )
}

export interface CardComment {
  author: string
  body: string
  created_at: number
  id: number
}

export interface CardAttachment {
  filename: string
  id: number
  size: number
  stored_path: string
}

export interface CardDetails {
  attachments: CardAttachment[]
  comments: CardComment[]
  /** Why the card is stuck, when a worker failed on it. */
  failure: null | string
  /** What the agent handed back, if it worked on the card: its summary, else the stored result. */
  outcome: null | string
}

export async function loadCardDetails(profile: string, cardId: string): Promise<CardDetails> {
  const res = await api<{
    attachments?: CardAttachment[]
    comments: CardComment[]
    task: { last_failure_error?: null | string; latest_summary?: null | string; result?: null | string }
  }>(taskPath(profile, cardId))

  return {
    attachments: res.attachments ?? [],
    comments: res.comments,
    failure: res.task.last_failure_error || null,
    outcome: res.task.latest_summary || res.task.result || null
  }
}

export async function addCardComment(profile: string, cardId: string, body: string) {
  await api(`${KANBAN}/tasks/${encodeURIComponent(cardId)}/comments?${boardQuery(profile)}`, 'POST', {
    author: 'me',
    body
  })
}

const commentPath = (profile: string, id: number) => `${KANBAN}/comments/${id}?${boardQuery(profile)}`

export const editCardComment = (profile: string, commentId: number, body: string) =>
  api(commentPath(profile, commentId), 'PATCH', { body })

export const deleteCardComment = (profile: string, commentId: number) => api(commentPath(profile, commentId), 'DELETE')

export const deleteCardAttachment = (profile: string, attachmentId: number) =>
  api(`${KANBAN}/attachments/${attachmentId}?${boardQuery(profile)}`, 'DELETE')

/**
 * Pick local files and attach them to the card. The REST bridge only speaks
 * JSON, so the bytes go up base64-encoded (the IPC read is capped at 16 MB).
 * Returns how many were attached; throws on the first file that fails.
 */
export async function attachFilesToCard(profile: string, cardId: string): Promise<number> {
  const desktop = window.hermesDesktop
  const paths = await desktop.selectPaths({ multiple: true, title: 'Attach files' })

  for (const path of paths) {
    const dataUrl = await desktop.readFileDataUrl(path)

    await api(`${KANBAN}/tasks/${encodeURIComponent(cardId)}/attachments/base64?${boardQuery(profile)}`, 'POST', {
      content_base64: dataUrl,
      content_type: /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? null,
      filename: path.split(/[\\/]/).pop() || 'file'
    })
  }

  return paths.length
}

/**
 * Whether a session still exists. Reads the profile's session list through the
 * primary backend (no per-profile backend is started). Anything but a definite
 * 404 counts as "still there": a flaky network must not unlink a live chat.
 */
export async function sessionExists(profile: string, sessionId: string): Promise<boolean> {
  try {
    await api(
      `/api/sessions/${encodeURIComponent(sessionId)}?profile=${encodeURIComponent(directionBoardSlug(profile))}`
    )

    return true
  } catch (err) {
    return !isNotFoundError(err)
  }
}

/** Forget the card's chat (e.g. the session was deleted) so it can start a fresh one. */
export function unlinkCardChat(profile: string, card: DirectionCard) {
  return mutate(
    () => patchCard(card.id, { chat_session_id: null }),
    () => api(taskPath(profile, card.id), 'PATCH', { chat_session_id: '' })
  )
}

/** Put a stuck card back in the queue (the dispatcher picks it up again if it is the agent's). */
export function retryCard(profile: string, card: DirectionCard) {
  return mutate(
    () => patchCard(card.id, { status: 'ready' }),
    () => api(taskPath(profile, card.id), 'PATCH', { status: 'ready' })
  )
}

/** Move a card to another direction (board). The server copies it over whole, then removes the original. */
export function moveCardToDirection(profile: string, card: DirectionCard, target: string) {
  return mutate(
    () => setCards(cards => cards.filter(c => c.id !== card.id)),
    () =>
      api(`${KANBAN}/tasks/${encodeURIComponent(card.id)}/move?${boardQuery(profile)}`, 'POST', {
        to_board: directionBoardSlug(target)
      })
  )
}
