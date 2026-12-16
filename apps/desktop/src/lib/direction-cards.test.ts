import { describe, expect, it } from 'vitest'

import {
  boardCards,
  type BoardColumn,
  cardChatPrompt,
  cardIsDone,
  cardOwner,
  directionBoardSlug,
  type DirectionCard,
  groupOverview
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

describe('boardCards', () => {
  const columns: BoardColumn[] = [
    { name: 'todo', tasks: [card('t1', 'todo'), card('t2', 'todo')] },
    { name: 'ready', tasks: [card('r1', 'ready')] },
    { name: 'running', tasks: [card('x1', 'running')] },
    { name: 'done', tasks: [card('d1', 'done'), card('d2', 'done')] },
    { name: 'archived', tasks: [card('a1', 'archived')] }
  ]

  it('shows finished cards by default-style listing, after the open ones', () => {
    expect(boardCards(columns, { showDone: true }).map(c => c.id)).toEqual(['x1', 'r1', 't1', 't2', 'd1', 'd2'])
  })

  it('can hide finished cards, and always hides archived ones', () => {
    const ids = boardCards(columns, { showDone: false }).map(c => c.id)

    expect(ids).toEqual(['x1', 'r1', 't1', 't2'])
    expect(boardCards(columns, { showDone: true }).map(c => c.id)).not.toContain('a1')
  })

  it('keeps unknown statuses instead of losing the card', () => {
    expect(boardCards([{ name: 'x', tasks: [card('u1', 'weird')] }], { showDone: false }).map(c => c.id)).toEqual([
      'u1'
    ])
  })

  it('knows which cards are done', () => {
    expect(cardIsDone({ status: 'done' })).toBe(true)
    expect(cardIsDone({ status: 'ready' })).toBe(false)
  })
})

describe('cardChatPrompt', () => {
  it('is the title alone, or title plus body', () => {
    expect(cardChatPrompt({ body: null, title: ' Ship it ' })).toBe('Ship it')
    expect(cardChatPrompt({ body: '  details  ', title: 'Ship it' })).toBe('Ship it\n\ndetails')
  })
})

describe('groupOverview', () => {
  const o = (id: string, direction: string, status: string, assignee: null | string = null) => ({
    ...card(id, status, { assignee }),
    direction
  })

  it('separates what waits on me, what agents carry and what is stuck, across directions', () => {
    const groups = groupOverview([
      o('a', 'acme', 'todo'),
      o('b', 'home', 'ready', 'home'),
      o('c', 'acme', 'blocked', 'acme'),
      o('d', 'home', 'blocked'),
      o('e', 'acme', 'running', 'acme')
    ])

    expect(groups.mine.map(c => c.id)).toEqual(['a'])
    expect(groups.agents.map(c => c.id)).toEqual(['b', 'e'])
    // Blocked cards are stuck whoever they are for, and not double-counted.
    expect(groups.stuck.map(c => c.id)).toEqual(['c', 'd'])
  })

  it('never lists finished or archived cards', () => {
    const groups = groupOverview([o('a', 'acme', 'done'), o('b', 'acme', 'archived'), o('c', 'acme', 'todo')])

    expect([...groups.mine, ...groups.agents, ...groups.stuck].map(c => c.id)).toEqual(['c'])
  })
})
