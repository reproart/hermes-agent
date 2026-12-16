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

export type CardOwner = 'agent' | 'me'

export interface DirectionCard {
  assignee: null | string
  body: null | string
  /** The one chat that belongs to this card; null until it is first opened. */
  chat_session_id: null | string
  comment_count?: number
  id: string
  priority: number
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
 * Cards of a board in display order: open work first (most active on top),
 * then finished cards when `showDone` is set. Archived cards never show.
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
    .sort((a, b) => rank(a.card.status) - rank(b.card.status) || a.index - b.index)
    .map(({ card }) => card)

  return showDone ? [...open, ...all.filter(cardIsDone)] : open
}

/** First message of a card's chat: the card itself, nothing added to the system prompt. */
export function cardChatPrompt(card: Pick<DirectionCard, 'body' | 'title'>): string {
  const title = card.title.trim()
  const body = card.body?.trim()

  return body ? `${title}\n\n${body}` : title
}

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
