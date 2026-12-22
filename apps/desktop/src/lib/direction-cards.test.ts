import { describe, expect, it } from 'vitest'

import {
  boardCards,
  type BoardColumn,
  cardChatPrompt,
  cardIsDone,
  cardOwner,
  defaultReminderLocal,
  directionBoardSlug,
  type DirectionCard,
  formatBytes,
  groupOverview,
  isNotFoundError,
  mailLink,
  movePriorities,
  parseReminderLocal,
  reminderJobName,
  reminderPending,
  reminderPrompt,
  reminderSchedule
,
  reorderPriorities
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

  it('puts higher priority first, then the more active status', () => {
    const cols: BoardColumn[] = [
      { name: 'todo', tasks: [card('t1', 'todo'), card('t2', 'todo', { priority: 5 })] },
      { name: 'running', tasks: [card('x1', 'running')] }
    ]

    expect(boardCards(cols, { showDone: false }).map(c => c.id)).toEqual(['t2', 'x1', 't1'])
  })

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
  it('is the title, the body if any, and the card id', () => {
    expect(cardChatPrompt({ body: null, id: 't_1', title: ' Ship it ' })).toBe('Ship it\n\nCard: t_1')
    expect(cardChatPrompt({ body: '  details  ', id: 't_1', title: 'Ship it' })).toBe('Ship it\n\ndetails\n\nCard: t_1')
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

describe('reminders', () => {
  const now = Date.parse('2030-01-01T00:00:00Z')

  it('is pending only while the fire time is ahead and a job is linked', () => {
    expect(reminderPending({ reminder_at: now / 1000 + 60, reminder_job_id: 'j' }, now)).toBe(true)
    expect(reminderPending({ reminder_at: now / 1000 - 60, reminder_job_id: 'j' }, now)).toBe(false)
    expect(reminderPending({ reminder_at: now / 1000 + 60, reminder_job_id: null }, now)).toBe(false)
    expect(reminderPending({}, now)).toBe(false)
  })

  it('schedules as an ISO timestamp cron reads as a one-shot', () => {
    expect(reminderSchedule(Date.parse('2030-12-17T06:00:00Z'))).toBe('2030-12-17T06:00:00.000Z')
  })

  it('names the job after the card and keeps the name bounded', () => {
    expect(reminderJobName('  Call the bank ')).toBe('Reminder: Call the bank')
    expect(reminderJobName('x'.repeat(500)).length).toBeLessThanOrEqual(100)
  })

  it('puts the card and its direction in the prompt, without empty sections', () => {
    const withBody = reminderPrompt({ body: 'invoice 42', status: 'todo', title: 'Pay it' }, 'acme')

    expect(withBody).toContain('Direction: acme')
    expect(withBody).toContain('Task: Pay it')
    expect(withBody).toContain('Details: invoice 42')
    expect(reminderPrompt({ body: null, status: 'todo', title: 'Pay it' }, 'acme')).not.toContain('Details:')
  })
})

describe('reminder time input', () => {
  it('defaults to tomorrow 09:00 local, across a month boundary too', () => {
    expect(defaultReminderLocal(new Date(2030, 0, 5, 18, 30))).toBe('2030-01-06T09:00')
    expect(defaultReminderLocal(new Date(2030, 0, 31, 23, 59))).toBe('2030-02-01T09:00')
  })

  it('accepts only a parsable time at least a minute ahead', () => {
    const now = new Date(2030, 0, 5, 12, 0).getTime()

    expect(parseReminderLocal('2030-01-05T12:30', now)).toBe(new Date(2030, 0, 5, 12, 30).getTime())
    expect(parseReminderLocal('2030-01-05T12:00', now)).toBeNull()
    expect(parseReminderLocal('2020-01-01T09:00', now)).toBeNull()
    expect(parseReminderLocal('', now)).toBeNull()
    expect(parseReminderLocal('garbage', now)).toBeNull()
  })
})

describe('movePriorities', () => {
  const open = [
    { id: 'a', priority: 0 },
    { id: 'b', priority: 0 },
    { id: 'c', priority: 0 }
  ]

  it('renumbers by position so ties never decide the order', () => {
    // Moving c up swaps it with b: the order becomes a, c, b -> 3, 2, 1.
    expect(movePriorities(open, 'c', -1)).toEqual([
      { id: 'a', priority: 3 },
      { id: 'c', priority: 2 },
      { id: 'b', priority: 1 }
    ])
  })

  it('only touches cards whose priority changes', () => {
    const ordered = [
      { id: 'a', priority: 3 },
      { id: 'b', priority: 2 },
      { id: 'c', priority: 1 }
    ]

    expect(movePriorities(ordered, 'b', 1)).toEqual([
      { id: 'c', priority: 2 },
      { id: 'b', priority: 1 }
    ])
  })

  it('does nothing at the edges or for an unknown card', () => {
    expect(movePriorities(open, 'a', -1)).toEqual([])
    expect(movePriorities(open, 'c', 1)).toEqual([])
    expect(movePriorities(open, 'zzz', 1)).toEqual([])
  })
})

describe('reorderPriorities (drag and drop)', () => {
  const open = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, priority: 4 - i }))

  it('moves a card to the dropped slot and shifts the ones in between', () => {
    // d dropped on a: d, a, b, c -> 4, 3, 2, 1
    expect(reorderPriorities(open, 'd', 'a')).toEqual([
      { id: 'd', priority: 4 },
      { id: 'a', priority: 3 },
      { id: 'b', priority: 2 },
      { id: 'c', priority: 1 }
    ])
    // a dropped on c: b, c, a, d -> only a, b, c change
    expect(reorderPriorities(open, 'a', 'c').map(c => c.id)).toEqual(['b', 'c', 'a'])
  })

  it('ignores dropping on itself or on an unknown card', () => {
    expect(reorderPriorities(open, 'a', 'a')).toEqual([])
    expect(reorderPriorities(open, 'a', 'zzz')).toEqual([])
    expect(reorderPriorities(open, 'zzz', 'a')).toEqual([])
  })
})

describe('formatBytes', () => {
  it('uses the largest sensible unit', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2 KB')
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB')
  })
})

describe('isNotFoundError', () => {
  it('is true only for a definite 404 from the REST bridge', () => {
    expect(isNotFoundError(new Error('404: {"detail":"Session not found"}'))).toBe(true)
    expect(isNotFoundError(new Error('500: boom'))).toBe(false)
    expect(isNotFoundError(new Error('timeout after 15000ms'))).toBe(false)
    expect(isNotFoundError(new Error('connect ECONNREFUSED 127.0.0.1:404'))).toBe(false)
    expect(isNotFoundError('404: gone')).toBe(true)
  })
})

describe('mailLink', () => {
  it('finds the letter a card was made from, also inside markdown', () => {
    const link = 'message://%3Cm%2F1%2Bx@example.com%3E'

    expect(mailLink(`Ответить Ане\n${link}`)).toBe(link)
    expect(mailLink(`[Письмо](${link}).`)).toBe(link)
    expect(mailLink('no letter, https://example.com')).toBeNull()
    expect(mailLink(null)).toBeNull()
  })
})
