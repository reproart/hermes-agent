import { describe, expect, it } from 'vitest'

import {
  type BoardColumn,
  cardChatPrompt,
  cardOwner,
  directionBoardSlug,
  type DirectionCard,
  openCards
} from './direction-cards'

const card = (id: string, status: string, patch: Partial<DirectionCard> = {}): DirectionCard => ({
  assignee: null,
  body: null,
  chat_session_id: null,
  id,
  priority: 0,
  status,
  title: `card ${id}`,
  ...patch
})

describe('cardOwner', () => {
  it('is the agent only when an assignee is set', () => {
    expect(cardOwner({ assignee: null })).toBe('me')
    expect(cardOwner({ assignee: '' })).toBe('me')
    expect(cardOwner({ assignee: '  ' })).toBe('me')
    expect(cardOwner({ assignee: 'research' })).toBe('agent')
  })
})

describe('directionBoardSlug', () => {
  it('maps a profile to its board and the default profile to the default board', () => {
    expect(directionBoardSlug('Acme')).toBe('acme')
    expect(directionBoardSlug(' acme ')).toBe('acme')
    expect(directionBoardSlug('')).toBe('default')
    expect(directionBoardSlug(null)).toBe('default')
  })
})

describe('openCards', () => {
  const columns: BoardColumn[] = [
    { name: 'todo', tasks: [card('t1', 'todo'), card('t2', 'todo')] },
    { name: 'ready', tasks: [card('r1', 'ready')] },
    { name: 'running', tasks: [card('x1', 'running')] },
    { name: 'done', tasks: [card('d1', 'done')] },
    { name: 'archived', tasks: [card('a1', 'archived')] }
  ]

  it('drops finished and archived cards', () => {
    const ids = openCards(columns).map(c => c.id)

    expect(ids).not.toContain('d1')
    expect(ids).not.toContain('a1')
  })

  it('floats active work up and keeps the board order within a status', () => {
    expect(openCards(columns).map(c => c.id)).toEqual(['x1', 'r1', 't1', 't2'])
  })

  it('keeps unknown statuses instead of losing the card', () => {
    expect(openCards([{ name: 'x', tasks: [card('u1', 'weird')] }]).map(c => c.id)).toEqual(['u1'])
  })
})

describe('cardChatPrompt', () => {
  it('is the title alone, or title plus body', () => {
    expect(cardChatPrompt({ body: null, title: ' Ship it ' })).toBe('Ship it')
    expect(cardChatPrompt({ body: '  details  ', title: 'Ship it' })).toBe('Ship it\n\ndetails')
  })
})
