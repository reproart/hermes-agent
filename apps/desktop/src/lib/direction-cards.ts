/**
 * Pure helpers for the "direction board": the list of cards shown on the new-
 * chat start screen. A direction is a Hermes profile; its cards live on the
 * kanban board whose slug is the profile name.
 *
 * Who a card is for is encoded by the existing kanban `assignee` field, no new
 * schema: a card with an assignee is the agent's (the dispatcher picks it up
 * once it is `ready`); a card without one is the user's and is never
 * dispatched.
 */

import { type DueState, dueState } from '@/lib/due-dates'
import type { RepeatRule } from '@/lib/repeat'

export type CardOwner = 'agent' | 'me'

export interface DirectionCard {
  assignee: null | string
  body: null | string
  /** The one chat that belongs to this card; null until it is first opened. */
  chat_session_id: null | string
  comment_count?: number
  /** Deadline, 'YYYY-MM-DD'. */
  due_date?: null | string
  id: string
  priority: number
  /** Cron job that will deliver this card's one-shot reminder, and when (epoch seconds). */
  last_failure_error?: null | string
  reminder_at?: null | number
  reminder_job_id?: null | string
  /** Closing the card creates the next one. Never without `due_date`. */
  repeat?: null | RepeatRule
  status: string
  title: string
}

export interface BoardColumn {
  name: string
  tasks: DirectionCard[]
}

// Most "alive" first, so what is running or waiting on the user floats up.
const STATUS_ORDER = ['running', 'review', 'blocked', 'ready', 'todo', 'triage', 'scheduled'] as const

const DONE_STATUS = 'done'

export const cardIsDone = (card: Pick<DirectionCard, 'status'>): boolean => card.status === DONE_STATUS

export const cardOwner = (card: Pick<DirectionCard, 'assignee'>): CardOwner => (card.assignee?.trim() ? 'agent' : 'me')

/** The board slug for a direction. Profile names already satisfy the kanban slug rules. */
export const directionBoardSlug = (profile: null | string | undefined): string =>
  (profile ?? '').trim().toLowerCase() || 'default'

/**
 * Cards of a board in display order: open work first — highest priority on top,
 * then the most active status, then board order — and finished cards after
 * when `showDone` is set. Archived cards never show.
 */
export function boardCards(columns: readonly BoardColumn[], { showDone }: { showDone: boolean }): DirectionCard[] {
  const rank = (status: string) => {
    const i = (STATUS_ORDER as readonly string[]).indexOf(status)

    return i === -1 ? STATUS_ORDER.length : i
  }

  const all = columns.flatMap(column => column.tasks).filter(card => card.status !== 'archived')

  const open = all
    .filter(card => !cardIsDone(card))
    .map((card, index) => ({ card, index }))
    .sort(
      (a, b) =>
        (b.card.priority ?? 0) - (a.card.priority ?? 0) ||
        rank(a.card.status) - rank(b.card.status) ||
        a.index - b.index
    )
    .map(({ card }) => card)

  return showDone ? [...open, ...all.filter(cardIsDone)] : open
}

/**
 * Priorities that realise moving the open card `id` to the slot currently held
 * by `target` (everything in between shifts by one). The whole list is
 * renumbered by position (top = highest) so the result never depends on ties,
 * and only cards whose priority actually changes are returned.
 */
export function reorderPriorities(
  open: readonly Pick<DirectionCard, 'id' | 'priority'>[],
  id: string,
  target: string
): { id: string; priority: number }[] {
  const from = open.findIndex(card => card.id === id)
  const to = open.findIndex(card => card.id === target)

  if (from === -1 || to === -1 || from === to) {
    return []
  }

  const order = open.map(card => card.id)

  order.splice(to, 0, ...order.splice(from, 1))

  const current = new Map(open.map(card => [card.id, card.priority ?? 0]))

  return order
    .map((cardId, index) => ({ id: cardId, priority: order.length - index }))
    .filter(entry => current.get(entry.id) !== entry.priority)
}

/** The same, for moving one step up (-1) or down (+1). */
export function movePriorities(
  open: readonly Pick<DirectionCard, 'id' | 'priority'>[],
  id: string,
  step: -1 | 1
): { id: string; priority: number }[] {
  const neighbour = open[open.findIndex(card => card.id === id) + step]

  return neighbour ? reorderPriorities(open, id, neighbour.id) : []
}

export const formatBytes = (bytes: number): string =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 * 1024
      ? `${Math.round(bytes / 1024)} KB`
      : bytes < 1024 ** 3
        ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
        : `${(bytes / 1024 ** 3).toFixed(1)} GB`

/**
 * First message of a card's chat: the card itself plus its id, so the agent can
 * find it on the board with its `cards` tool. Nothing goes into the system prompt.
 */
export function cardChatPrompt(card: Pick<DirectionCard, 'body' | 'id' | 'title'>): string {
  return [card.title.trim(), card.body?.trim(), `Card: ${card.id}`].filter(Boolean).join('\n\n')
}

/** The link to a letter in the Mail app that the agent puts into a card made from it. */
export const mailLink = (text: null | string | undefined): null | string =>
  text?.match(/message:\/\/%3C[^\s<>()[\]"']+%3E/i)?.[0] ?? null

export interface OverviewCard extends DirectionCard {
  /** Board slug (= profile name) the card lives on. */
  direction: string
}

export interface Overview {
  /** Cards with an agent on them that are moving (or waiting for it to pick them up). */
  agents: OverviewCard[]
  /** Open cards for the user that are not stuck. */
  mine: OverviewCard[]
  /** Blocked cards, whoever they are for: these need a decision. */
  stuck: OverviewCard[]
}

/** Split the open cards of every direction into what the overview shows. Finished and archived cards never appear. */
export function groupOverview(cards: readonly OverviewCard[]): Overview {
  const open = cards.filter(card => !cardIsDone(card) && card.status !== 'archived')
  const stuck = open.filter(card => card.status === 'blocked')
  const rest = open.filter(card => card.status !== 'blocked')

  return {
    agents: rest.filter(card => cardOwner(card) === 'agent'),
    mine: rest.filter(card => cardOwner(card) === 'me'),
    stuck
  }
}

/** The overview by urgency: every open card is in exactly one group. */
export interface OverviewPlan extends Overview {
  overdue: OverviewCard[]
  /** Due within the next seven days. */
  soon: OverviewCard[]
  today: OverviewCard[]
}

/** Cards with a near deadline first (earliest on top, whoever they are for); the rest as in `groupOverview`. */
export function planOverview(cards: readonly OverviewCard[], today: string): OverviewPlan {
  const near = (state: DueState) => (card: OverviewCard) =>
    Boolean(card.due_date) && dueState(card.due_date ?? '', today) === state

  const open = cards.filter(card => !cardIsDone(card) && card.status !== 'archived')

  const pick = (state: DueState) =>
    open.filter(near(state)).sort((a, b) => (a.due_date ?? '').localeCompare(b.due_date ?? ''))

  return {
    ...groupOverview(open.filter(card => !card.due_date || dueState(card.due_date, today) === 'later')),
    overdue: pick('overdue'),
    soon: pick('soon'),
    today: pick('today')
  }
}

/** The reminder is still ahead (once it has fired it stops being shown). */
export const reminderPending = (card: Pick<DirectionCard, 'reminder_at' | 'reminder_job_id'>, nowMs: number): boolean =>
  Boolean(card.reminder_job_id) && typeof card.reminder_at === 'number' && card.reminder_at * 1000 > nowMs

/** One-shot cron schedule string for a wall-clock time (cron parses an ISO timestamp as `once`). */
export const reminderSchedule = (whenMs: number): string => new Date(whenMs).toISOString()

export const reminderJobName = (title: string): string => `Reminder: ${title.trim().slice(0, 80)}`

/**
 * Prompt of the cron job that delivers a card's reminder. The job is run by the
 * model so it can add useful context to the bare card text. It runs in the
 * default profile's cron (the one scheduler that is always ticking while the
 * app is open), so everything it needs about the card is carried here.
 */
export function reminderPrompt(card: Pick<DirectionCard, 'body' | 'status' | 'title'>, direction: string): string {
  const body = card.body?.trim()

  return [
    'You are sending the user a reminder about one of their tasks. Your reply is delivered to them as a message, so write only the message itself.',
    '',
    `Direction: ${direction}`,
    `Task: ${card.title.trim()}`,
    ...(body ? [`Details: ${body}`] : []),
    `Task status: ${card.status}`,
    '',
    'Write a short, friendly reminder in the same language as the task. Say what the task is and, where it helps, add one or two concrete, useful things: a first step, relevant facts you can look up, or what to prepare. Do not invent facts about the user. Keep it under 120 words.'
  ].join('\n')
}

const pad2 = (n: number) => String(n).padStart(2, '0')

/** Value for a `datetime-local` input: tomorrow, 09:00, in the user's own time zone. */
export function defaultReminderLocal(now: Date): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0)

  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** A reminder must be a real time at least this far ahead, or cron would treat it as missed. */
const MIN_LEAD_MS = 60_000

export function parseReminderLocal(value: string, nowMs: number): null | number {
  const ms = Date.parse(value)

  return Number.isFinite(ms) && ms >= nowMs + MIN_LEAD_MS ? ms : null
}

/** The desktop's REST bridge rejects with `"<status>: <body>"`; a definite 404 is the only "it's gone" signal. */
export const isNotFoundError = (err: unknown): boolean =>
  /^404\b/.test(err instanceof Error ? err.message : String(err))
